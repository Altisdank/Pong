/* PONG group-chat controller. No external requests, keys or telemetry.
 * Two to four AI chat tabs take turns. Each AI gets the task plus everything the others wrote since its
 * last turn; the last AI writes the group's final answer. The tab whose turn it is gets brought to the
 * front, because chat sites stop drawing their answer in a hidden tab. */
'use strict';
const L = globalThis.PongLogic;
const KEY = 'pongSession';
const MAX_LOG = 16;
const KEEP_CHARS = 24000; // per answer, in the session transcript
let queue = Promise.resolve();

function serialize(task) {
  const p = queue.then(task, task);
  queue = p.catch(() => {});
  return p;
}
async function getSession() {
  const result = await browser.storage.local.get(KEY);
  return result[KEY] || { status: 'idle', turn: 0, log: [] };
}
async function save(s) {
  await browser.storage.local.set({ [KEY]: s });
  await badge(s);
}
function note(s, text, tone = '') {
  s.log = [...(s.log || []), { time: Date.now(), text, tone }].slice(-MAX_LOG);
}
async function badge(s) {
  if (!browser.action?.setBadgeText) return;
  const text = s.status === 'running' ? `${s.turn}/${s.maxTurns}` : s.status === 'done' ? '✓' : s.status === 'error' ? '!' : '';
  const color = s.status === 'error' ? '#a5483e' : s.status === 'done' ? '#3f7d4a' : '#b8913f';
  try { await browser.action.setBadgeText({ text }); await browser.action.setBadgeBackgroundColor({ color }); } catch { /* ignore */ }
}
async function tellTabs(s, message, exceptTabId) {
  for (const slot of s.slots || []) {
    if (slot.id === exceptTabId) continue;
    try { await browser.tabs.sendMessage(slot.id, message); } catch { /* tab closed or no page script */ }
  }
}
async function halt(reason, status = 'stopped') {
  const s = await getSession();
  if (s.status !== 'running') return s;
  s.status = status;
  s.pending = null;
  s.error = status === 'error' ? reason : '';
  note(s, reason, status === 'error' ? 'err' : '');
  await save(s);
  await tellTabs(s, { kind: 'PONG_END', text: status === 'error' ? `Stopped: ${reason}` : reason, tone: status === 'error' ? 'err' : 'ok' });
  return s;
}

const NO_RECEIVER = /Receiving end does not exist|Could not establish connection|No matching message handler/i;
// Tabs opened before the add-on was (re)loaded have no page script yet. Inject it once and retry.
async function deliver(tabId, message) {
  try {
    return await browser.tabs.sendMessage(tabId, message);
  } catch (e) {
    if (!NO_RECEIVER.test(String(e?.message || e)) || !browser.scripting) throw e;
    try {
      await browser.scripting.executeScript({ target: { tabId }, files: ['compat.js', 'content.js'] });
    } catch (err) {
      const m = String(err?.message || err);
      throw new Error(/permission|access|host/i.test(m) ? 'PONG has no access to this site yet. Open the PONG popup and press Grant access.' : m);
    }
    return browser.tabs.sendMessage(tabId, message);
  }
}
// Chat sites stop drawing in a hidden tab, so the AI whose turn it is gets shown.
async function showTab(s, slot) {
  if (!s.follow) return;
  try {
    const tab = await browser.tabs.update(slot.id, { active: true });
    if (tab && browser.windows?.update) await browser.windows.update(tab.windowId, { focused: true });
  } catch { /* the tab may be gone; the next step reports it */ }
}

async function slotFor(tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Choose a valid tab.');
  const tab = await browser.tabs.get(tabId);
  const provider = L.providerForUrl(tab.url);
  if (!provider) throw new Error('Pick tabs with an AI chat: ChatGPT, Claude, Gemini, DeepSeek and so on.');
  return { id: tab.id, provider, name: L.providerName(provider), host: new URL(tab.url).hostname, title: tab.title || '', seen: 0, introduced: false };
}

async function start(input) {
  const running = await getSession();
  if (running.status === 'running') throw new Error('A group chat is already running. Stop it first.');
  // Paywall hook (off by default, see license.js).
  const license = globalThis.PongLicense ? await globalThis.PongLicense.status() : { allowed: true };
  if (!license.allowed) throw new Error('The trial has ended. Buy a licence to continue.');
  const mission = L.clean(input.mission);
  if (mission.length < 5 || mission.length > 6000) throw new Error('Write a task of 5 to 6,000 characters.');
  const ids = (Array.isArray(input.tabIds) ? input.tabIds : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  if (ids.length < 2 || ids.length > 4) throw new Error('Choose 2 to 4 AI chats.');
  if (new Set(ids).size !== ids.length) throw new Error('Choose a different tab for each AI.');
  const slots = [];
  for (const id of ids) slots.push(await slotFor(id));
  // The same AI twice gets a number, so everyone in the chat can tell them apart.
  slots.forEach((s, i) => {
    if (slots.filter((o) => o.provider === s.provider).length > 1) s.name = `${s.name} ${slots.slice(0, i + 1).filter((o) => o.provider === s.provider).length}`;
  });
  const first = Math.min(Math.max(Number(input.startIndex) || 0, 0), slots.length - 1);
  const order = slots.map((_, k) => slots[(first + k) % slots.length].name);
  const s = {
    id: crypto.randomUUID(), status: 'running', started: Date.now(),
    slots, order, first, mission,
    maxTurns: Math.max(slots.length, L.clamp(input.maxTurns, 2, 24)),
    replyChars: L.clamp(input.replyChars, 300, 6000),
    follow: input.follow !== false,
    turn: 0, transcript: [], pending: null, final: null, finalFrom: null, error: '', log: [],
  };
  note(s, `Group chat started: ${order.join(' → ')}, ${s.maxTurns} messages.`);
  await save(s);
  await sendTurn(s, first);
  return { ok: true, session: await getSession() };
}

// Write the next message to slot i and hand it to that tab.
async function sendTurn(s, i) {
  const slot = s.slots[i];
  const turn = s.turn + 1;
  const final = turn >= s.maxTurns;
  const token = L.makeToken();
  const fresh = s.transcript.slice(slot.seen).filter((m) => m.slot !== i).map((m) => ({ name: m.name, text: m.text }));
  const next = s.slots[(i + 1) % s.slots.length].name;
  const text = L.makeTurn({
    token, turn, maxTurns: s.maxTurns, to: slot.name, names: s.order, mission: s.mission,
    intro: !slot.introduced, messages: fresh, final, next: final ? '' : next, replyChars: s.replyChars,
  });
  slot.introduced = true;
  slot.seen = s.transcript.length;
  s.pending = { slot: i, token, turn, phase: 'typing', chars: 0, hidden: false, since: Date.now(), updated: Date.now() };
  note(s, `Message ${turn} of ${s.maxTurns} to ${slot.name}${final ? ' (final answer)' : ''}`);
  await save(s);
  await showTab(s, slot);
  try {
    const res = await deliver(slot.id, { kind: 'PONG_DELIVER', sessionId: s.id, token, text, name: slot.name, turn, maxTurns: s.maxTurns, final });
    const cur = await getSession();
    if (cur.status === 'running' && cur.id === s.id && cur.pending?.token === token && cur.pending.phase === 'typing') {
      cur.pending.phase = 'waiting';
      cur.pending.updated = Date.now();
      await save(cur);
    }
    return res;
  } catch (e) {
    const reason = `Could not write in ${slot.name}: ${String(e?.message || e)}`;
    await halt(reason, 'error');
    throw new Error(reason);
  }
}

async function handleReply(msg, sender) {
  const s = await getSession();
  if (s.status !== 'running' || s.id !== msg.sessionId || !s.pending) return { ok: false, ignored: 'no group chat is waiting' };
  const i = s.pending.slot;
  const slot = s.slots[i];
  if (sender.tab?.id !== slot.id || msg.token !== s.pending.token) return { ok: false, ignored: 'not the AI PONG is waiting for' };
  const text = L.clean(msg.text);
  if (!text) {
    await halt(`${slot.name} gave an empty answer.`, 'error');
    return { ok: false };
  }
  s.transcript.push({ slot: i, name: slot.name, text: text.slice(0, KEEP_CHARS), at: Date.now() });
  s.turn += 1;
  s.pending = null;
  note(s, `${slot.name} answered, ${text.length.toLocaleString('en-US')} characters`);
  if (s.turn >= s.maxTurns) {
    s.status = 'done';
    s.final = text.slice(0, KEEP_CHARS);
    s.finalFrom = slot.name;
    note(s, `Done. Final answer from ${slot.name}.`, 'ok');
    await save(s);
    await tellTabs(s, { kind: 'PONG_END', text: `Done: final answer from ${slot.name}. Open PONG to copy it.`, tone: 'ok' }, slot.id);
    return { ok: true, finished: true };
  }
  await save(s);
  const next = (i + 1) % s.slots.length;
  try { await sendTurn(s, next); } catch { return { ok: false }; }
  return { ok: true, next: s.slots[next].name };
}

async function handleProgress(msg, sender) {
  const s = await getSession();
  if (s.status !== 'running' || s.id !== msg.sessionId || !s.pending || msg.token !== s.pending.token) return { ok: false };
  const slot = s.slots[s.pending.slot];
  if (sender.tab?.id !== slot.id) return { ok: false };
  const p = s.pending;
  const hidden = !!msg.hidden;
  if (hidden && !p.hidden) { p.hiddenSince = Date.now(); note(s, `${slot.name} is paused: its tab is hidden.`); }
  if (!hidden) p.hiddenSince = 0;
  p.hidden = hidden;
  p.phase = msg.phase === 'writing' ? 'writing' : 'waiting';
  p.chars = Number(msg.chars) || 0;
  p.updated = Date.now();
  // Still hidden after a while (you looked at another tab): show it again, at most every 30 seconds.
  if (hidden && s.follow && Date.now() - p.hiddenSince > 12000 && Date.now() - (p.refocusedAt || 0) > 30000) {
    p.refocusedAt = Date.now();
    await save(s);
    await showTab(s, slot);
    return { ok: true };
  }
  await save(s);
  return { ok: true };
}

async function handleError(msg, sender) {
  const s = await getSession();
  if (s.status !== 'running' || s.id !== msg.sessionId || !s.pending) return { ok: true };
  const slot = s.slots[s.pending.slot];
  if (sender.tab?.id === slot.id && (!msg.token || msg.token === s.pending.token)) {
    await halt(`${slot.name}: ${String(msg.message || 'unknown problem').slice(0, 300)}`, 'error');
  }
  return { ok: true };
}

async function resumePending(s) {
  const p = s.pending;
  const slot = s.slots[p.slot];
  try {
    const result = await deliver(slot.id, { kind: 'PONG_RESUME', sessionId: s.id, token: p.token, name: slot.name });
    if (result?.ok) return;
  } catch { /* The page may have gone away during recovery. */ }
  await halt(`Could not find the pending message in ${slot.name}. Reopen the original chat and start again. Nothing was resent.`, 'error');
}

// While the popup is open, check on a tab that went quiet.
async function checkOnPending(s) {
  const p = s.pending;
  if (s.status !== 'running' || !p || p.phase === 'typing') return;
  if (Date.now() - p.updated < 45000 || Date.now() - (p.checkedAt || 0) < 30000) return;
  p.checkedAt = Date.now();
  await save(s);
  await resumePending(s);
}

async function onMessage(msg, sender) {
  if (!msg || typeof msg !== 'object') return { ok: false };
  switch (msg.kind) {
    case 'PONG_GET': {
      const s = await getSession();
      await checkOnPending(s);
      return { ok: true, session: await getSession() };
    }
    case 'PONG_START': return start(msg);
    case 'PONG_STOP': return { ok: true, session: await halt('Stopped by you.') };
    case 'PONG_REPLY': return handleReply(msg, sender);
    case 'PONG_PROGRESS': return handleProgress(msg, sender);
    case 'PONG_ERROR': return handleError(msg, sender);
    case 'PONG_CLEAR': {
      const s = await getSession();
      if (s.status === 'running') return { ok: false };
      await save({ status: 'idle', turn: 0, log: [] });
      return { ok: true };
    }
    default: return { ok: false };
  }
}
browser.runtime.onMessage.addListener((msg, sender) => serialize(() => onMessage(msg, sender)));

browser.tabs.onRemoved.addListener((tabId) => {
  serialize(async () => {
    const s = await getSession();
    const slot = s.status === 'running' && (s.slots || []).find((x) => x.id === tabId);
    if (slot) await halt(`The ${slot.name} tab was closed.`, 'error');
  });
});
browser.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.url && change.status !== 'complete') return;
  serialize(async () => {
    const s = await getSession();
    if (s.status !== 'running') return;
    const i = (s.slots || []).findIndex((x) => x.id === tabId);
    if (i < 0) return;
    const slot = s.slots[i];
    if (change.url) {
      let host = '';
      try { host = new URL(change.url).hostname; } catch { /* ignore */ }
      if (host && host !== slot.host) { await halt(`The ${slot.name} tab left ${slot.host}.`, 'error'); return; }
    }
    // The page reloaded while PONG waited for this AI: pick the answer up again from the page.
    if (change.status === 'complete' && s.pending?.slot === i && s.pending.phase !== 'typing') {
      await resumePending(s);
    }
  });
});

// Never resume or post on its own after a browser restart or an add-on update.
async function interrupt() {
  const s = await getSession();
  if (s.status === 'running') {
    s.status = 'interrupted';
    s.pending = null;
    note(s, 'Interrupted by a browser restart or an update. Start again.', 'err');
    await save(s);
  } else {
    await badge(s);
  }
}
browser.runtime.onStartup.addListener(() => serialize(interrupt));
browser.runtime.onInstalled.addListener(() => serialize(interrupt));
