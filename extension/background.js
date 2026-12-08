/* PONG session controller. No external requests, keys, or telemetry. */
'use strict';
const L = globalThis.PongLogic;
const KEY = 'pongSession';
const MAX_LOG = 8;
let queue = Promise.resolve();

function serialize(task) {
  const p = queue.then(task, task);
  queue = p.catch(() => {});
  return p;
}
async function getSession() {
  const result = await browser.storage.local.get(KEY);
  return result[KEY] || { status: 'idle', turns: 0, log: [] };
}
async function save(session) { await browser.storage.local.set({ [KEY]: session }); }
function append(session, text) {
  session.log = [...(session.log || []), { time: Date.now(), text }].slice(-MAX_LOG);
}
async function disarm(session) {
  for (const tabId of Object.values(session.tabs || {})) {
    try { await browser.tabs.sendMessage(tabId, { kind: 'PONG_DISARM' }); } catch { /* tab closed */ }
  }
}
async function halt(reason, status = 'stopped') {
  const session = await getSession();
  if (session.status !== 'running') return session;
  session.status = status;
  session.waitingOn = null;
  session.error = status === 'error' ? reason : '';
  append(session, reason);
  await save(session);
  await disarm(session);
  return session;
}
const NO_RECEIVER = /Receiving end does not exist|Could not establish connection|No matching message handler/i;
// Tabs opened before the add-on was (re)loaded have no content script. Inject it once and retry.
async function deliver(tabId, message) {
  try {
    return await browser.tabs.sendMessage(tabId, message);
  } catch (e) {
    if (!NO_RECEIVER.test(String(e?.message || e)) || !browser.scripting) throw e;
    await browser.scripting.executeScript({ target: { tabId }, files: ['compat.js', 'content.js'] });
    return browser.tabs.sendMessage(tabId, message);
  }
}
async function tabInfo(tabId) {
  if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Choose a valid tab.');
  const tab = await browser.tabs.get(tabId);
  const provider = L.providerForUrl(tab.url);
  if (!provider) throw new Error('Choose an existing conversation on a supported AI site.');
  return { id: tab.id, provider, name: L.providerName(provider), url: L.canonical(tab.url), title: tab.title || provider };
}
/** Who is in the round, in order. New: tabIds [2..4] and startIndex. Old: chatgptTabId + claudeTabId + startProvider. */
function readRound(input) {
  if (Array.isArray(input.tabIds)) {
    const ids = input.tabIds.map(Number).filter(n => Number.isInteger(n) && n >= 0);
    return { ids, first: Number(input.startIndex) || 0 };
  }
  return { ids: [Number(input.chatgptTabId), Number(input.claudeTabId)], first: input.startProvider === 'claude' ? 1 : 0 };
}
async function start(input) {
  const running = await getSession();
  if (running.status === 'running') throw new Error('Stop the current session first.');
  // Paywall hook (off by default, see license.js).
  const license = globalThis.PongLicense ? await globalThis.PongLicense.status() : { allowed: true };
  if (!license.allowed) throw new Error('The trial has ended. Buy a licence to continue.');
  const mission = L.clean(input.mission);
  if (mission.length < 5 || mission.length > 4000) throw new Error('Write a task of 5 to 4,000 characters.');
  const round = readRound(input);
  if (round.ids.length < 2 || round.ids.length > 4) throw new Error('Choose 2 to 4 chats.');
  if (new Set(round.ids).size !== round.ids.length) throw new Error('Choose a different tab for each AI.');
  const slots = [];
  for (const id of round.ids) slots.push(await tabInfo(id));
  // Same provider twice gets a number, so the log and the messages stay clear.
  slots.forEach((s, i) => { if (slots.filter(o => o.name === s.name).length > 1) s.name = `${s.name} ${slots.slice(0, i + 1).filter(o => o.provider === s.provider).length}`; });
  const first = Math.min(Math.max(round.first, 0), slots.length - 1);
  const session = {
    id: crypto.randomUUID(), status: 'running', started: Date.now(),
    slots, tabs: slots.map(s => s.id),
    mission, first, maxTurns: L.clamp(input.maxTurns, 2, 20),
    replyChars: L.clamp(input.replyChars, 280, 6000),
    memoryChars: L.clamp(input.memoryChars, 200, 1600),
    memory: '', turns: 0, waitingOn: first, last: null, error: '', log: []
  };
  append(session, `Started with ${slots[first].name}: ${slots.map(s => s.name).join(', ')}, max ${session.maxTurns} replies`);
  await save(session);
  try {
    await deliver(slots[first].id, {
      kind: 'PONG_DELIVER', sessionId: session.id,
      expectedUrl: slots[first].url,
      text: L.makeInitial(mission, slots[first].name, slots.map(s => s.name))
    });
    return { ok: true, session: await getSession() };
  } catch (e) {
    await halt(`Could not start: ${e.message}`, 'error');
    throw new Error(`Could not write in the first chat: ${e.message}`);
  }
}
async function handleReply(sender, msg) {
  const session = await getSession();
  if (session.status !== 'running' || session.id !== msg.sessionId) return { ok: false, ignored: true };
  const fromSlot = session.slots[session.waitingOn];
  if (sender.tab?.id !== fromSlot.id) return { ok: false, ignored: true };
  if (L.canonical(sender.tab?.url || '') !== fromSlot.url) {
    await halt('The conversation address changed. Session stopped for safety.', 'error');
    return { ok: false };
  }
  const reply = L.clean(msg.reply);
  if (!reply || reply.length < 4 || reply.length > 300000) return { ok: false, ignored: true };
  session.turns += 1;
  if (session.turns >= session.maxTurns) {
    append(session, `Done: ${session.turns} replies. Limit reached.`);
    await save(session);
    await halt(`Stopped after ${session.turns} replies.`);
    return { ok: true, finished: true };
  }
  const next = (session.waitingOn + 1) % session.slots.length;
  const toSlot = session.slots[next];
  const payload = L.makeRelay({ from: fromSlot.name, to: toSlot.name, turn: session.turns, mission: session.mission,
    memory: session.memory, reply, replyChars: session.replyChars, memoryChars: session.memoryChars });
  session.memory = L.updateMemory(session.memory, `${fromSlot.name}: ${reply}`, session.memoryChars);
  session.waitingOn = next;
  session.last = { from: fromSlot.name, to: toSlot.name, originalChars: payload.originalChars,
    deliveredChars: payload.deliveredChars, clipped: payload.clipped, at: Date.now() };
  append(session, `${fromSlot.name} to ${toSlot.name}, ${payload.deliveredChars} characters${payload.clipped ? ' (cut)' : ''}`);
  await save(session);
  try {
    await deliver(toSlot.id, {
      kind: 'PONG_DELIVER', sessionId: session.id,
      expectedUrl: toSlot.url, text: payload.body
    });
    return { ok: true };
  } catch (e) {
    await halt(`The handover failed: ${e.message}`, 'error');
    return { ok: false };
  }
}
async function onMessage(msg, sender) {
  if (!msg || typeof msg !== 'object') return { ok: false };
  switch (msg.kind) {
    case 'PONG_GET': return { ok: true, session: await getSession() };
    case 'PONG_START': return start(msg);
    case 'PONG_STOP': return { ok: true, session: await halt('Stopped by you.') };
    case 'PONG_REPLY': return handleReply(sender, msg);
    case 'PONG_ERROR': {
      const s = await getSession();
      const slot = s.slots?.[s.waitingOn];
      if (s.status === 'running' && s.id === msg.sessionId && slot && sender.tab?.id === slot.id) {
        await halt(`Problem in ${slot.name}: ${String(msg.message).slice(0, 250)}`, 'error');
      }
      return { ok: true };
    }
    default: return { ok: false };
  }
}
browser.runtime.onMessage.addListener((msg, sender) => serialize(() => onMessage(msg, sender)));

browser.tabs.onRemoved.addListener(tabId => {
  serialize(async () => {
    const s = await getSession();
    if (s.status === 'running' && Object.values(s.tabs).includes(tabId)) await halt('A linked tab was closed.', 'error');
  });
});
browser.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.url) return;
  serialize(async () => {
    const s = await getSession();
    const slot = s.status === 'running' && (s.slots || []).find(x => x.id === tabId);
    if (!slot) return;
    try {
      if (L.canonical(change.url) !== slot.url) await halt('A linked tab left its conversation.', 'error');
    } catch { await halt('Invalid conversation address.', 'error'); }
  });
});

// Never automatically resume or post after a full browser restart/extension reload.
async function interrupt() {
  const s = await getSession();
  if (s.status === 'running') {
    s.status = 'interrupted'; s.waitingOn = null;
    append(s, 'Interrupted by a restart. Start again by hand.');
    await save(s);
  }
}
browser.runtime.onStartup.addListener(() => serialize(interrupt));
browser.runtime.onInstalled.addListener(() => serialize(interrupt));
