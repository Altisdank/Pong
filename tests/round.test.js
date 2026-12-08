const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const L = require('../extension/shared.js');

test('the supported AI sites are recognised by their conversation addresses', () => {
  assert.equal(L.providerForUrl('https://gemini.google.com/app/1a2b3c'), 'gemini');
  assert.equal(L.providerForUrl('https://chat.deepseek.com/a/chat/s/9f8e-7d'), 'deepseek');
  assert.equal(L.providerForUrl('https://grok.com/c/abc-123'), 'grok');
  assert.equal(L.providerForUrl('https://chat.mistral.ai/chat/abc'), 'mistral');
  assert.equal(L.providerForUrl('https://www.perplexity.ai/search/what-is-x.abc'), 'perplexity');
  assert.equal(L.providerForUrl('https://copilot.microsoft.com/chats/abc'), 'copilot');
  assert.equal(L.providerForUrl('https://gemini.google.com/app'), null);
  assert.equal(L.providerForUrl('https://gemini.google.com.evil.com/app/1'), null);
  assert.ok(L.HOSTS.includes('https://chat.deepseek.com/*'));
});

function load() {
  const script = name => fs.readFileSync(path.join(__dirname, '../extension', name), 'utf8');
  const local = {}; const deliveries = [];
  const tabs = {
    1: { id: 1, url: 'https://gemini.google.com/app/g1', title: 'Gemini' },
    2: { id: 2, url: 'https://chat.deepseek.com/a/chat/s/d2', title: 'DeepSeek' },
    3: { id: 3, url: 'https://chatgpt.com/c/c3', title: 'ChatGPT' },
    4: { id: 4, url: 'https://claude.ai/chat/k4', title: 'Claude' },
  };
  let handler;
  const browser = {
    storage: { local: { async get(k) { return { [k]: local[k] }; }, async set(o) { Object.assign(local, o); } } },
    runtime: { onMessage: { addListener(fn) { handler = fn; } }, onStartup: { addListener() {} }, onInstalled: { addListener() {} } },
    tabs: { async get(id) { if (!tabs[id]) throw new Error('Unknown tab'); return tabs[id]; },
      async sendMessage(id, m) { deliveries.push({ id, ...m }); return { ok: true }; },
      onRemoved: { addListener() {} }, onUpdated: { addListener() {} } },
  };
  const ctx = vm.createContext({ browser, crypto: webcrypto, console, URL, globalThis: null });
  ctx.globalThis = ctx;
  vm.runInContext(script('shared.js'), ctx);
  vm.runInContext(script('background.js'), ctx);
  return { local, deliveries, tabs, call: (m, s = {}) => handler(m, s) };
}

test('a square of four AIs answers in turn and stops at the limit', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [1, 2, 3, 4], startIndex: 0, mission: 'Review the site and agree', maxTurns: 6 });
  assert.equal(b.deliveries[0].id, 1);
  assert.match(b.deliveries[0].text, /3 other AIs \(DeepSeek, ChatGPT, Claude\)/);
  const order = [1, 2, 3, 4, 1, 2];
  for (let i = 0; i < 6; i++) {
    await b.call({ kind: 'PONG_REPLY', sessionId: b.local.pongSession.id, reply: `Answer ${i + 1}. Next step: check part ${i + 1}.` }, { tab: b.tabs[order[i]] });
  }
  const sent = b.deliveries.filter(d => d.kind === 'PONG_DELIVER').map(d => d.id);
  assert.deepEqual(sent, [1, 2, 3, 4, 1, 2]);
  assert.match(b.deliveries.find(d => d.id === 3 && d.kind === 'PONG_DELIVER').text, /DEEPSEEK → CHATGPT/);
  assert.equal(b.local.pongSession.status, 'stopped');
  assert.equal(b.local.pongSession.turns, 6);
  assert.match(b.local.pongSession.memory, /Gemini/);
});

test('a reply from an AI that is not next in turn is ignored', async () => {
  const b = load();
  await b.call({ kind: 'PONG_START', tabIds: [1, 2, 3], mission: 'Three-way test', maxTurns: 6 });
  await b.call({ kind: 'PONG_REPLY', sessionId: b.local.pongSession.id, reply: 'I am not next in turn.' }, { tab: b.tabs[3] });
  assert.equal(b.local.pongSession.turns, 0);
});

test('the same tab twice or a single chat is refused', async () => {
  const b = load();
  await assert.rejects(b.call({ kind: 'PONG_START', tabIds: [1, 1], mission: 'Duplicate tabs' }), /different tab/);
  await assert.rejects(b.call({ kind: 'PONG_START', tabIds: [1], mission: 'Only one chat' }), /2 to 4/);
});
