const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

// The background script with a small fake browser around it.
function load({ noScriptIn = [] } = {}) {
  const script = (name) => fs.readFileSync(path.join(__dirname, '../extension', name), 'utf8');
  const local = {};
  const sent = [];
  const shown = [];
  const focused = [];
  const injected = [];
  const badges = [];
  const tabs = {
    1: { id: 1, windowId: 9, url: 'https://gemini.google.com/app', title: 'Gemini' },
    2: { id: 2, windowId: 9, url: 'https://chat.deepseek.com/', title: 'DeepSeek' },
    3: { id: 3, windowId: 9, url: 'https://chatgpt.com/', title: 'ChatGPT' },
    4: { id: 4, windowId: 9, url: 'https://claude.ai/new', title: 'Claude' },
    5: { id: 5, windowId: 9, url: 'https://claude.ai/login', title: 'Sign in' },
  };
  const ready = new Set([1, 2, 3, 4].filter((id) => !noScriptIn.includes(id)));
  const listeners = {};
  const ev = (name) => ({ addListener(fn) { listeners[name] = fn; } });
  const browser = {
    storage: { local: { async get(k) { return { [k]: structuredClone(local[k]) }; }, async set(o) { Object.assign(local, structuredClone(o)); } } },
    runtime: { onMessage: ev('message'), onStartup: ev('startup'), onInstalled: ev('installed') },
    scripting: { async executeScript({ target }) { injected.push(target.tabId); ready.add(target.tabId); } },
    windows: { async update(id, info) { focused.push(id); return { id, ...info }; } },
    action: { async setBadgeText({ text }) { badges.push(text); }, async setBadgeBackgroundColor() {} },
    tabs: {
      async get(id) { if (!tabs[id]) throw new Error('No tab with id ' + id); return tabs[id]; },
      async update(id) { shown.push(id); return tabs[id]; },
      async sendMessage(id, m) {
        if (!ready.has(id)) throw new Error('Could not establish connection. Receiving end does not exist.');
        sent.push({ id, ...m });
        return { ok: true };
      },
      onRemoved: ev('removed'), onUpdated: ev('updated'),
    },
  };
  const context = vm.createContext({ browser, crypto: webcrypto, console, URL, structuredClone, globalThis: null });
  context.globalThis = context;
  vm.runInContext(script('shared.js'), context);
  vm.runInContext(script('background.js'), context);
  const call = (m, sender = {}) => listeners.message(m, sender);
  const session = () => local.pongSession;
  const delivered = () => sent.filter((x) => x.kind === 'PONG_DELIVER');
  // Answer as the AI PONG is waiting for.
  const answer = async (text) => {
    const s = session();
    const tabId = s.slots[s.pending.slot].id;
    return call({ kind: 'PONG_REPLY', sessionId: s.id, token: s.pending.token, text }, { tab: tabs[tabId] });
  };
  return { local, sent, shown, focused, injected, badges, tabs, listeners, call, session, delivered, answer };
}

test('a four-AI group chat goes round in order and ends with the final answer', async () => {
  const b = load();
  const r = await b.call({ kind: 'PONG_START', tabIds: [1, 2, 3, 4], startIndex: 0, mission: 'Bästa sättet att lära sig spanska på tre månader?', maxTurns: 8, replyChars: 1500 });
  assert.equal(r.ok, true);
  for (let n = 1; n <= 8; n++) await b.answer(`Svar ${n} från ${b.session().slots[b.session().pending.slot].name}. Vi är överens om poäng ${n}.`);
  const order = b.delivered().map((d) => d.id);
  assert.deepEqual(order, [1, 2, 3, 4, 1, 2, 3, 4]);
  const s = b.session();
  assert.equal(s.status, 'done');
  assert.equal(s.turn, 8);
  assert.equal(s.finalFrom, 'Claude');
  assert.match(s.final, /Svar 8 från Claude/);
  assert.match(b.delivered()[7].text, /LAST message/);
  assert.equal(b.badges.at(-1), '✓');
});

test('every AI hears what all the others said since its last turn', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [1, 2, 3], mission: 'Planera en resa', maxTurns: 6 });
  await b.answer('Gemini föreslår Lissabon.');
  await b.answer('DeepSeek föreslår Porto.');
  const toChatGPT = b.delivered()[2].text;
  assert.match(toChatGPT, /— Gemini:\nGemini föreslår Lissabon/);
  assert.match(toChatGPT, /— DeepSeek:\nDeepSeek föreslår Porto/);
  assert.match(toChatGPT, /You are ChatGPT in a group chat with Gemini and DeepSeek/);
  await b.answer('ChatGPT väljer båda.');
  const backToGemini = b.delivered()[3].text;
  assert.match(backToGemini, /— DeepSeek:/);
  assert.match(backToGemini, /— ChatGPT:/);
  assert.doesNotMatch(backToGemini, /— Gemini:/, 'an AI is not sent its own message back');
  assert.doesNotMatch(backToGemini, /You are Gemini in a group chat/, 'the introduction is sent once');
});

test('the AI whose turn it is gets brought to the front, unless switched off', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  await b.answer('Ett.');
  assert.deepEqual(b.shown, [3, 4]);
  assert.deepEqual(b.focused, [9, 9]);
  const c = load();
  await c.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4, follow: false });
  await c.answer('Ett.');
  assert.deepEqual(c.shown, []);
});

test('answers from the wrong tab or with an old token are ignored, not relayed', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  const s = b.session();
  const r1 = await b.call({ kind: 'PONG_REPLY', sessionId: s.id, token: s.pending.token, text: 'Fel flik' }, { tab: b.tabs[4] });
  const r2 = await b.call({ kind: 'PONG_REPLY', sessionId: s.id, token: '#old00', text: 'Gammalt svar' }, { tab: b.tabs[3] });
  assert.equal(r1.ok, false);
  assert.equal(r2.ok, false);
  assert.equal(b.delivered().length, 1);
  assert.equal(b.session().turn, 0);
});

test('tabs opened before the add-on loaded get the page script injected', async () => {
  const b = load({ noScriptIn: [3, 4] });
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  await b.answer('Ett.');
  assert.deepEqual(b.injected, [3, 4]);
  assert.deepEqual(b.delivered().map((d) => d.id), [3, 4]);
});

test('a problem in a tab stops the chat with a clear reason', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  const s = b.session();
  await b.call({ kind: 'PONG_ERROR', sessionId: s.id, token: s.pending.token, message: 'Cannot find the message box.' }, { tab: b.tabs[3] });
  assert.equal(b.session().status, 'error');
  assert.match(b.session().error, /ChatGPT: Cannot find the message box/);
  assert.equal(b.badges.at(-1), '!');
});

test('closing a tab or leaving the site stops the chat', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  b.listeners.updated(4, { url: 'https://example.com/' });
  await new Promise((r) => setTimeout(r, 10));
  assert.match(b.session().error, /Claude tab left claude.ai/);
  const c = load();
  await c.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  c.listeners.updated(3, { url: 'https://chatgpt.com/c/new-id' });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.session().status, 'running', 'a new chat getting its own address is fine');
  c.listeners.removed(4);
  await new Promise((r) => setTimeout(r, 10));
  assert.match(c.session().error, /Claude tab was closed/);
});

test('progress from the waiting AI is shown, and a hidden tab is brought back', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  const s = b.session();
  await b.call({ kind: 'PONG_PROGRESS', sessionId: s.id, token: s.pending.token, phase: 'writing', chars: 420, hidden: false }, { tab: b.tabs[3] });
  assert.equal(b.session().pending.chars, 420);
  assert.equal(b.session().pending.phase, 'writing');
  await b.call({ kind: 'PONG_PROGRESS', sessionId: s.id, token: s.pending.token, phase: 'writing', chars: 420, hidden: true }, { tab: b.tabs[3] });
  assert.equal(b.session().pending.hidden, true);
  // 13 seconds later it is still hidden: PONG shows the tab again.
  const cur = b.local.pongSession; cur.pending.hiddenSince -= 13000;
  await b.call({ kind: 'PONG_PROGRESS', sessionId: s.id, token: s.pending.token, phase: 'writing', chars: 500, hidden: true }, { tab: b.tabs[3] });
  assert.deepEqual(b.shown, [3, 3]);
});

test('bad starts are refused with a reason', async () => {
  const b = load();
  await assert.rejects(b.call({ kind: 'PONG_START', tabIds: [3], mission: 'Diskutera' }), /2 to 4/);
  await assert.rejects(b.call({ kind: 'PONG_START', tabIds: [3, 3], mission: 'Diskutera' }), /different tab/);
  await assert.rejects(b.call({ kind: 'PONG_START', tabIds: [3, 5], mission: 'Diskutera' }), /AI chat/);
  await assert.rejects(b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'x' }), /5 to 6,000/);
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  await assert.rejects(b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera' }), /already running/);
});

test('the same AI twice gets numbered names, and the limit is at least one turn each', async () => {
  const b = load();
  b.tabs[6] = { id: 6, windowId: 9, url: 'https://chatgpt.com/c/two', title: 'ChatGPT 2' };
  await b.call({ kind: 'PONG_START', tabIds: [3, 6, 4], mission: 'Diskutera', maxTurns: 2 });
  assert.deepEqual(b.session().slots.map((x) => x.name), ['ChatGPT 1', 'ChatGPT 2', 'Claude']);
  assert.equal(b.session().maxTurns, 3);
});

test('after a browser restart PONG never posts on its own, and late answers are ignored', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  const s = b.session();
  await b.listeners.startup();
  assert.equal(b.session().status, 'interrupted');
  const r = await b.call({ kind: 'PONG_REPLY', sessionId: s.id, token: s.pending.token, text: 'Sent svar' }, { tab: b.tabs[3] });
  assert.equal(r.ok, false);
  assert.equal(b.delivered().length, 1);
});

test('stop ends the chat and tells the tabs', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [3, 4], mission: 'Diskutera', maxTurns: 4 });
  await b.call({ kind: 'PONG_STOP' });
  assert.equal(b.session().status, 'stopped');
  assert.equal(b.sent.filter((m) => m.kind === 'PONG_END').length, 2);
});

test('the page script guards against double loading and replaces an orphaned copy', () => {
  const src = fs.readFileSync(path.join(__dirname, '../extension/content.js'), 'utf8');
  assert.match(src, /const prev = window.__pongContent;\n  if \(prev && prev.alive\(\)\) return;/);
  assert.match(src, /data-message-complete/, 'knows the 2026 ChatGPT finished-answer marker');
  assert.match(src, /response-footer\.complete/, 'knows the Gemini finished-answer marker');
  assert.match(src, /data-is-streaming/, 'knows the Claude streaming marker');
  assert.doesNotMatch(src, /aria-label="Skicka/, 'no hard-coded Swedish labels: language-independent signals are used');
});
