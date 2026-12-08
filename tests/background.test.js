const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

test('relay is restricted to the selected pair, alternates once, and stops at max turns', async () => {
  const script = name => fs.readFileSync(path.join(__dirname, '../extension', name), 'utf8');
  const local = {};
  const deliveries = [];
  const tabs = {
    101: { id: 101, url: 'https://chatgpt.com/c/test-1', title: 'ChatGPT Test' },
    202: { id: 202, url: 'https://claude.ai/chat/test-2', title: 'Claude Test' }
  };
  let handler;
  const browser = {
    storage: { local: {
      async get(k) { return { [k]: local[k] }; },
      async set(obj) { Object.assign(local, obj); }
    } },
    runtime: {
      onMessage: { addListener(fn) { handler = fn; } },
      onStartup: { addListener() {} }, onInstalled: { addListener() {} }
    },
    tabs: {
      async get(id) { if (!tabs[id]) throw new Error('Unknown tab'); return tabs[id]; },
      async sendMessage(id, message) { deliveries.push({ id, ...message }); return { ok: true }; },
      onRemoved: { addListener() {} }, onUpdated: { addListener() {} }
    }
  };
  const context = vm.createContext({ browser, crypto: webcrypto, console, URL, globalThis: null });
  context.globalThis = context;
  vm.runInContext(script('shared.js'), context);
  vm.runInContext(script('background.js'), context);
  const mission = 'Granska en designspecifikation och välj det bästa alternativet.';
  await handler({ kind: 'PONG_START', chatgptTabId: 101, claudeTabId: 202, mission, maxTurns: 2, replyChars: 600, memoryChars: 450 }, {});
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].id, 101);
  assert.match(deliveries[0].text, /SHARED TASK/);
  const sessionId = local.pongSession.id;
  await handler({ kind: 'PONG_REPLY', sessionId, reply: 'Den här texten ska ignoreras.' }, { tab: { id: 999, url: tabs[101].url } });
  assert.equal(deliveries.length, 1);
  await handler({ kind: 'PONG_REPLY', sessionId, reply: 'Jag föreslår en typografisk startsida.' }, { tab: { id: 101, url: tabs[101].url } });
  assert.equal(deliveries.length, 2);
  assert.equal(deliveries[1].id, 202);
  assert.match(deliveries[1].text, /typografisk startsida/);
  assert.equal(local.pongSession.turns, 1);
  await handler({ kind: 'PONG_REPLY', sessionId, reply: 'Bra idé. Jag väljer det förslaget.' }, { tab: { id: 202, url: tabs[202].url } });
  assert.equal(local.pongSession.status, 'stopped');
  assert.equal(local.pongSession.turns, 2);
  assert.equal(deliveries.filter(d => d.kind === 'PONG_DELIVER').length, 2);
  assert.equal(deliveries.filter(d => d.kind === 'PONG_DISARM').length, 2);
});
