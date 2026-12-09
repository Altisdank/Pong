const { test } = require('node:test');
const assert = require('node:assert/strict');
const L = require('../extension/shared.js');

test('any chat page on a supported site can be picked, also a fresh new chat', () => {
  assert.equal(L.providerForUrl('https://chatgpt.com/'), 'chatgpt');
  assert.equal(L.providerForUrl('https://chatgpt.com/uc/6b18fdab-c068'), 'chatgpt');
  assert.equal(L.providerForUrl('https://chatgpt.com/c/abc-12'), 'chatgpt');
  assert.equal(L.providerForUrl('https://claude.ai/new'), 'claude');
  assert.equal(L.providerForUrl('https://gemini.google.com/app'), 'gemini');
  assert.equal(L.providerForUrl('https://chat.deepseek.com/a/chat/s/9f8e'), 'deepseek');
  assert.equal(L.providerForUrl('https://www.perplexity.ai/search/x.abc'), 'perplexity');
});
test('sign-in pages, lookalike hosts and plain http are refused', () => {
  assert.equal(L.providerForUrl('https://claude.ai/login?from=logout'), null);
  assert.equal(L.providerForUrl('https://chat.deepseek.com/sign_in'), null);
  assert.equal(L.providerForUrl('https://claude.ai.evil.com/chat/1'), null);
  assert.equal(L.providerForUrl('https://evil.com/chatgpt.com/'), null);
  assert.equal(L.providerForUrl('http://chatgpt.com/'), null);
  assert.equal(L.providerForUrl('not a url'), null);
  assert.ok(L.HOSTS.includes('https://chat.deepseek.com/*'));
});
test('short text stays intact, long text keeps start and end with a clear note', () => {
  assert.deepEqual(L.compact('En tydlig rekommendation.', 500), { text: 'En tydlig rekommendation.', clipped: false });
  const c = L.compact('START ' + 'a'.repeat(6000) + ' SLUT', 600);
  assert.ok(c.clipped);
  assert.ok(c.text.length <= 600);
  assert.match(c.text, /^START/);
  assert.match(c.text, /SLUT$/);
  assert.match(c.text, /left out the middle/);
});
test('clean keeps indentation for code but tidies blank lines', () => {
  assert.equal(L.clean('a  \r\n\r\n\r\n    if (x) {\n      y();\n    }  '), 'a\n\n    if (x) {\n      y();\n    }');
});
test('tokens are short, unique enough and easy to find', () => {
  const t = L.makeToken();
  assert.match(t, /^#[a-z2-9]{5}$/);
  const many = new Set(Array.from({ length: 500 }, () => L.makeToken()));
  assert.ok(many.size > 490);
});
test('the first message introduces the group, the task and who starts', () => {
  const m = L.makeTurn({ token: '#abcde', turn: 1, maxTurns: 8, to: 'Gemini', names: ['Gemini', 'DeepSeek', 'ChatGPT', 'Claude'], mission: 'Vad är bästa sättet att lära sig spanska?', intro: true, messages: [], next: 'DeepSeek' });
  assert.match(m, /^PONG #abcde · group chat · message 1 of 8 · to Gemini/);
  assert.match(m, /group chat with DeepSeek, ChatGPT and Claude/);
  assert.match(m, /Gemini → DeepSeek → ChatGPT → Claude/);
  assert.match(m, /TASK:\nVad är bästa sättet/);
  assert.match(m, /You start, Gemini/);
  assert.match(m, /same language as the task/);
});
test('later messages carry everything new from the others, newest in full', () => {
  const long = 'B'.repeat(3000);
  const m = L.makeTurn({ token: '#k3f9q', turn: 3, maxTurns: 8, to: 'ChatGPT', names: ['Gemini', 'DeepSeek', 'ChatGPT'], mission: 'Uppgift', intro: true,
    messages: [{ name: 'Gemini', text: 'A'.repeat(3000) }, { name: 'DeepSeek', text: long }], next: 'Gemini', replyChars: 1500 });
  assert.match(m, /NEW IN THE GROUP CHAT/);
  const gem = m.split('— Gemini:\n')[1].split('\n\n— DeepSeek')[0];
  const ds = m.split('— DeepSeek:\n')[1].split('\n\nYour turn')[0];
  assert.ok(gem.length <= 750, 'older message gets half the room');
  assert.ok(ds.length <= 1500 && ds.length > 1000, 'newest message gets the full room');
  assert.match(m, /Your turn, ChatGPT/);
  assert.match(m, /Gemini speaks next/);
});
test('a returning AI gets a short reminder instead of the whole introduction', () => {
  const m = L.makeTurn({ token: '#aaaaa', turn: 5, maxTurns: 8, to: 'Gemini', names: ['Gemini', 'Claude'], mission: 'Uppgift', intro: false, messages: [{ name: 'Claude', text: 'Hej' }], next: 'Claude' });
  assert.doesNotMatch(m, /You are Gemini in a group chat/);
  assert.match(m, /TASK \(reminder\): Uppgift/);
});
test('the last message asks for the agreed final answer', () => {
  const m = L.makeTurn({ token: '#zzzzz', turn: 8, maxTurns: 8, to: 'Claude', names: ['Gemini', 'Claude'], mission: 'X', intro: false, messages: [{ name: 'Gemini', text: 'Förslag' }], final: true });
  assert.match(m, /LAST message/);
  assert.match(m, /FINAL ANSWER:/);
  assert.doesNotMatch(m, /speaks next/);
});
