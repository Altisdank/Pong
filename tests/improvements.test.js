const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const L = require('../extension/shared.js');

test('ChatGPT project and custom GPT chats are accepted, lookalikes are not', () => {
  assert.equal(L.providerForUrl('https://chatgpt.com/g/g-p-6789abc-design/c/abc-123'), 'chatgpt');
  assert.equal(L.providerForUrl('https://chatgpt.com/g/g-abc123/c/xyz'), 'chatgpt');
  assert.equal(L.providerForUrl('https://chatgpt.com/g/g-abc123'), null);
  assert.equal(L.providerForUrl('https://chatgpt.com/gpts'), null);
  assert.equal(L.canonical('https://chatgpt.com/c/abc?model=gpt-5#x'), 'https://chatgpt.com/c/abc');
});

function loadBackground({ failFirstDelivery }) {
  const script = name => fs.readFileSync(path.join(__dirname, '../extension', name), 'utf8');
  const local = {}; const deliveries = []; const injected = [];
  const tabs = {
    101: { id: 101, url: 'https://chatgpt.com/c/test-1', title: 'ChatGPT' },
    202: { id: 202, url: 'https://claude.ai/chat/test-2', title: 'Claude' }
  };
  const ready = new Set(failFirstDelivery ? [] : [101, 202]);
  let handler;
  const browser = {
    storage: { local: { async get(k) { return { [k]: local[k] }; }, async set(o) { Object.assign(local, o); } } },
    runtime: { onMessage: { addListener(fn) { handler = fn; } }, onStartup: { addListener() {} }, onInstalled: { addListener() {} } },
    scripting: { async executeScript({ target, files }) { injected.push({ tabId: target.tabId, files }); ready.add(target.tabId); } },
    tabs: {
      async get(id) { if (!tabs[id]) throw new Error('Unknown tab'); return tabs[id]; },
      async sendMessage(id, m) {
        if (!ready.has(id)) throw new Error('Could not establish connection. Receiving end does not exist.');
        deliveries.push({ id, ...m }); return { ok: true };
      },
      onRemoved: { addListener() {} }, onUpdated: { addListener() {} }
    }
  };
  const context = vm.createContext({ browser, crypto: webcrypto, console, URL, globalThis: null });
  context.globalThis = context;
  vm.runInContext(script('shared.js'), context);
  vm.runInContext(script('background.js'), context);
  return { local, deliveries, injected, tabs, call: (m, s = {}) => handler(m, s) };
}

test('tabs opened before the add-on loaded get the content script injected once', async () => {
  const b = loadBackground({ failFirstDelivery: true });
  const r = await b.call({ kind: 'PONG_START', chatgptTabId: 101, claudeTabId: 202, mission: 'Testa reläet', maxTurns: 6, replyChars: 1100, memoryChars: 550 });
  assert.equal(r.ok, true);
  assert.deepEqual(b.injected.map(x => x.tabId), [101]);
  assert.equal(b.deliveries[0].id, 101);
  await b.call({ kind: 'PONG_REPLY', sessionId: b.local.pongSession.id, reply: 'Förslag: börja enkelt.' }, { tab: b.tabs[101] });
  assert.deepEqual(b.injected.map(x => x.tabId), [101, 202]);
  assert.equal(b.deliveries.at(-1).id, 202);
});

test('six-answer limit: last answer stays, no seventh delivery', async () => {
  const b = loadBackground({ failFirstDelivery: false });
  await b.call({ kind: 'PONG_START', chatgptTabId: 101, claudeTabId: 202, mission: 'Diskutera', startProvider: 'claude', maxTurns: 6, replyChars: 1100, memoryChars: 550 });
  assert.equal(b.deliveries[0].id, 202);
  const id = b.local.pongSession.id;
  let from = 202;
  for (let i = 1; i <= 6; i++) {
    await b.call({ kind: 'PONG_REPLY', sessionId: id, reply: `Svar nummer ${i}. Nästa steg: fortsätt.` }, { tab: b.tabs[from] });
    from = from === 202 ? 101 : 202;
  }
  assert.equal(b.local.pongSession.status, 'stopped');
  assert.equal(b.local.pongSession.turns, 6);
  assert.equal(b.deliveries.filter(d => d.kind === 'PONG_DELIVER').length, 6); // start + 5 relays
});

test('a reply from a tab that changed conversation stops the session', async () => {
  const b = loadBackground({ failFirstDelivery: false });
  await b.call({ kind: 'PONG_START', chatgptTabId: 101, claudeTabId: 202, mission: 'Diskutera', maxTurns: 6 });
  await b.call({ kind: 'PONG_REPLY', sessionId: b.local.pongSession.id, reply: 'Hej hej' }, { tab: { id: 101, url: 'https://chatgpt.com/c/annan' } });
  assert.equal(b.local.pongSession.status, 'error');
});

test('content script loads once and only on supported hosts', () => {
  const src = fs.readFileSync(path.join(__dirname, '../extension/content.js'), 'utf8');
  let listeners = 0;
  const run = host => {
    const win = {};
    const ctx = vm.createContext({ window: win, location: { hostname: host, origin: 'https://' + host, pathname: '/c/x' },
      browser: { runtime: { onMessage: { addListener() { listeners++; } } } } });
    vm.runInContext(src, ctx); vm.runInContext(src, ctx);
  };
  run('chatgpt.com'); assert.equal(listeners, 1);
  run('example.com'); assert.equal(listeners, 1);
});
