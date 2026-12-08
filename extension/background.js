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
async function tabInfo(tabId, provider) {
  if (!Number.isInteger(tabId) || tabId < 0) throw new Error('Choose a valid tab.');
  const tab = await browser.tabs.get(tabId);
  if (L.providerForUrl(tab.url) !== provider) throw new Error(`Choose an existing ${provider === 'claude' ? 'Claude' : 'ChatGPT'} conversation.`);
  return { id: tab.id, url: L.canonical(tab.url), title: tab.title || provider };
}
async function start(input) {
  const running = await getSession();
  if (running.status === 'running') throw new Error('Stop the current session first.');
  // Paywall hook (off by default, see license.js).
  const license = globalThis.PongLicense ? await globalThis.PongLicense.status() : { allowed: true };
  if (!license.allowed) throw new Error('The trial has ended. Buy a licence to continue.');
  const mission = L.clean(input.mission);
  if (mission.length < 5 || mission.length > 4000) throw new Error('Write a task of 5 to 4,000 characters.');
  const chatgpt = await tabInfo(input.chatgptTabId, 'chatgpt');
  const claude = await tabInfo(input.claudeTabId, 'claude');
  const first = input.startProvider === 'claude' ? 'claude' : 'chatgpt';
  const session = {
    id: crypto.randomUUID(), status: 'running', started: Date.now(),
    chatgpt, claude, tabs: { chatgpt: chatgpt.id, claude: claude.id },
    mission, first, maxTurns: L.clamp(input.maxTurns, 2, 20),
    replyChars: L.clamp(input.replyChars, 280, 6000),
    memoryChars: L.clamp(input.memoryChars, 200, 1600),
    memory: '', turns: 0, waitingOn: first, last: null, error: '', log: []
  };
  append(session, `Started with ${first === 'claude' ? 'Claude' : 'ChatGPT'}, max ${session.maxTurns} replies`);
  await save(session);
  try {
    await deliver(session.tabs[first], {
      kind: 'PONG_DELIVER', sessionId: session.id,
      expectedUrl: session[first].url,
      text: L.makeInitial(mission, first)
    });
    return { ok: true, session: await getSession() };
  } catch (e) {
    await halt(`Kunde inte starta: ${e.message}`, 'error');
    throw new Error(`Could not write in the first chat: ${e.message}`);
  }
}
async function handleReply(sender, msg) {
  const session = await getSession();
  if (session.status !== 'running' || session.id !== msg.sessionId) return { ok: false, ignored: true };
  const origin = sender.tab?.id;
  if (origin !== session.tabs[session.waitingOn]) return { ok: false, ignored: true };
  if (L.canonical(sender.tab?.url || '') !== session[session.waitingOn].url) {
    await halt('The conversation address changed. Session stopped for safety.', 'error');
    return { ok: false };
  }
  const reply = L.clean(msg.reply);
  if (!reply || reply.length < 4 || reply.length > 300000) return { ok: false, ignored: true };
  const from = session.waitingOn;
  session.turns += 1;
  if (session.turns >= session.maxTurns) {
    append(session, `Done: ${session.turns} replies. Limit reached.`);
    await save(session);
    await halt(`Stopped after ${session.turns} replies.`);
    return { ok: true, finished: true };
  }
  const to = from === 'claude' ? 'chatgpt' : 'claude';
  const payload = L.makeRelay({ from, to, turn: session.turns, mission: session.mission,
    memory: session.memory, reply, replyChars: session.replyChars, memoryChars: session.memoryChars });
  session.memory = L.updateMemory(session.memory, reply, session.memoryChars);
  session.waitingOn = to;
  session.last = { from, to, originalChars: payload.originalChars,
    deliveredChars: payload.deliveredChars, clipped: payload.clipped, at: Date.now() };
  append(session, `${from === 'claude' ? 'Claude' : 'ChatGPT'} to ${to === 'claude' ? 'Claude' : 'ChatGPT'}, ${payload.deliveredChars} characters${payload.clipped ? ' (cut)' : ''}`);
  await save(session);
  try {
    await deliver(session.tabs[to], {
      kind: 'PONG_DELIVER', sessionId: session.id,
      expectedUrl: session[to].url, text: payload.body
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
      if (s.status === 'running' && s.id === msg.sessionId && sender.tab?.id === s.tabs[s.waitingOn]) {
        await halt(`Problem in ${s.waitingOn}: ${String(msg.message).slice(0, 250)}`, 'error');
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
    if (s.status !== 'running' || !Object.values(s.tabs).includes(tabId)) return;
    const provider = tabId === s.tabs.chatgpt ? 'chatgpt' : 'claude';
    try {
      if (L.canonical(change.url) !== s[provider].url) await halt('A linked tab left its conversation.', 'error');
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
