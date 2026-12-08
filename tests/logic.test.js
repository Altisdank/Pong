const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../extension/shared.js');
test('only exact supported chat pages are accepted', () => {
  assert.equal(L.providerForUrl('https://chatgpt.com/c/abc-12'), 'chatgpt');
  assert.equal(L.providerForUrl('https://chat.openai.com/c/abc'), 'chatgpt');
  assert.equal(L.providerForUrl('https://claude.ai/chat/uuid123'), 'claude');
  assert.equal(L.providerForUrl('https://evil.com/chat/uuid'), null);
  assert.equal(L.providerForUrl('https://claude.ai.evil.com/chat/uuid'), null);
  assert.equal(L.providerForUrl('https://chatgpt.com/'), null);
  assert.equal(L.providerForUrl('http://chatgpt.com/c/abc'), null);
  assert.equal(L.providerForUrl('https://claude.ai/chat/'), null);
});
test('short replies remain intact', () => {
  const reply = 'En tydlig rekommendation.';
  assert.deepEqual(L.compact(reply, 500), { text: reply, clipped: false });
});
test('long replies get clearly marked omissions', () => {
  const reply = 'START ' + 'a'.repeat(6000) + ' SLUT';
  const c = L.compact(reply, 550);
  assert.ok(c.clipped);
  assert.ok(c.text.length < 700);
  assert.match(c.text, /START/);
  assert.match(c.text, /SLUT/);
  assert.match(c.text, /left out/);
});
test('relay contains provenance, mission, and new response but not whole history', () => {
  const x = L.makeRelay({ from: 'chatgpt', to: 'claude', turn: 2, mission: 'Skapa en unik sajt', memory: 'Beslut: ingen gradient.', reply: 'Testa typografisk layout.', replyChars: 1100, memoryChars: 550 });
  assert.match(x.body, /CHATGPT → CLAUDE/);
  assert.match(x.body, /Skapa en unik sajt/);
  assert.match(x.body, /Testa typografisk layout/);
  assert.equal(x.clipped, false);
});
test('memory is bounded', () => {
  let memory = '';
  for (let i = 0; i < 30; i++) memory = L.updateMemory(memory, `Beslut: Vi gör en sida med kontrast ${i}. Nästa steg: implementera del ${i}.`, 550);
  assert.ok(memory.length < 720);
  assert.match(memory, /29/);
});
