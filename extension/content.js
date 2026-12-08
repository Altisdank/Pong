/* PONG: page adapter. Best-effort support for the normal ChatGPT/Claude web interfaces. */
(() => {
  'use strict';
  // Guard: the background may inject this script on demand into tabs that were
  // open before the extension loaded. Never register listeners twice.
  if (window.__pongContentLoaded) return;
  window.__pongContentLoaded = true;

  const hostname = location.hostname;
  const provider = hostname === 'claude.ai' ? 'claude' :
    ['chatgpt.com', 'chat.openai.com'].includes(hostname) ? 'chatgpt' : null;
  if (!provider) return;

  const STABLE_MS = 3000;       // text must be unchanged this long before it counts as finished
  const TIMEOUT_MS = 300000;    // five minutes without a finished answer stops the session
  let watch = null;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const normalize = t => String(t || '').replace(/\s+/g, ' ').trim();
  const pageKey = () => location.origin + location.pathname;
  const buttonReady = b => !!(b && !b.disabled && b.getAttribute('aria-disabled') !== 'true');
  const visible = el => !!el && el.getClientRects().length > 0;

  // Keep paragraph breaks so the other AI gets readable text, but collapse noise.
  const readable = el => String(el?.innerText || el?.textContent || '')
    .replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  function assistantNodes() {
    const selectors = provider === 'chatgpt' ? [
      '[data-message-author-role="assistant"] .markdown',
      '[data-message-author-role="assistant"]'
    ] : [
      '[data-testid="assistant-message"] .markdown',
      '[data-testid="assistant-message"]',
      'div[data-is-streaming] .font-claude-response',
      '.font-claude-response',
      '.font-claude-message',
      'div[data-is-streaming]',
      '[data-testid="assistant-response"]'
    ];
    for (const selector of selectors) {
      const els = [...document.querySelectorAll(selector)].filter(visible)
        // drop nested matches so one answer is counted once
        .filter((el, _, all) => !all.some(o => o !== el && o.contains(el)));
      if (els.length) return els;
    }
    return [];
  }
  function latestAssistant() {
    const nodes = assistantNodes();
    return { count: nodes.length, text: nodes.length ? readable(nodes[nodes.length - 1]) : '' };
  }
  function generating() {
    if (document.querySelector([
      'button[data-testid="stop-button"]',
      'button[aria-label="Stop generating"]',
      'button[aria-label="Stop streaming"]',
      'button[aria-label="Stop response"]',
      'button[aria-label="Stop Response"]',
      'button[data-testid="stop-response-button"]',
      '[data-is-streaming="true"]',
      '.result-streaming'
    ].join(','))) return true;
    return false;
  }
  function getComposer() {
    const selectors = provider === 'chatgpt' ? [
      '#prompt-textarea[contenteditable="true"]', '#prompt-textarea',
      '[data-testid="composer-input"] [contenteditable="true"]',
      'form .ProseMirror[contenteditable="true"]',
      'textarea[placeholder]'
    ] : [
      '[data-testid="chat-input"][contenteditable="true"]',
      '[data-testid="chat-input"] [contenteditable="true"]',
      'fieldset .ProseMirror[contenteditable="true"]',
      '.ProseMirror[contenteditable="true"]',
      '[contenteditable="true"][data-placeholder]',
      '[role="textbox"][contenteditable="true"]'
    ];
    for (const selector of selectors) {
      const el = [...document.querySelectorAll(selector)].find(visible);
      if (el) return el;
    }
    return null;
  }
  const isField = el => el.matches('textarea, input');
  const composerText = el => isField(el) ? el.value : (el.innerText || el.textContent || '');

  function getSendButton(composer) {
    const selectors = provider === 'chatgpt' ? [
      'button[data-testid="send-button"]', 'button[data-testid="composer-send-button"]',
      'button#composer-submit-button',
      'button[aria-label="Send prompt"]', 'button[aria-label="Send message"]'
    ] : [
      'button[aria-label="Send message"]', 'button[aria-label="Send Message"]',
      'button[data-testid="send-button"]', 'button[aria-label="Send"]', 'button[aria-label="Send prompt"]'
    ];
    for (const selector of selectors) {
      const btn = [...document.querySelectorAll(selector)].find(buttonReady);
      if (btn) return btn;
    }
    const scope = composer?.closest('form, fieldset');
    const btn = scope?.querySelector('button[type="submit"]');
    return buttonReady(btn) ? btn : null;
  }
  const inserted = (composer, text) =>
    normalize(composerText(composer)).includes(normalize(text).slice(0, 45));

  // Strategy 1: synthetic paste. ProseMirror/Lexical editors handle it as a real paste,
  // keep line breaks and work even when the tab is in the background.
  function tryPaste(composer, text) {
    try {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      composer.dispatchEvent(ev);
    } catch { /* unsupported */ }
  }
  // Strategy 2: native editing command.
  function tryExec(composer, text) {
    try {
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(composer); range.collapse(false);
      selection.removeAllRanges(); selection.addRange(range);
      document.execCommand('insertText', false, text);
    } catch { /* unsupported */ }
  }
  async function insert(composer, text) {
    composer.focus();
    if (isField(composer)) {
      const proto = composer.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(composer, text);
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    tryPaste(composer, text);
    await sleep(250);
    if (inserted(composer, text)) return;
    if (normalize(composerText(composer))) return; // partial paste: let verification fail closed
    tryExec(composer, text);
    await sleep(250);
  }
  async function fillAndSend(text) {
    let composer = null;
    for (let i = 0; i < 25 && !composer; i++) { composer = getComposer(); if (!composer) await sleep(200); }
    if (!composer) throw new Error('Cannot find the message box. The site may have changed.');
    if (normalize(composerText(composer))) throw new Error('The message box already holds a draft. Clear it first so the wrong text is not sent.');
    await insert(composer, text);
    // Fail closed: never click a send button unless our text is really in the composer.
    if (!inserted(composer, text)) {
      throw new Error('Could not confirm the inserted text. Nothing was sent.');
    }
    let button = null;
    for (let i = 0; i < 30 && !button; i++) { button = getSendButton(composer); if (!button) await sleep(150); }
    if (!button) throw new Error('No active Send button found. The text is in the box but was not sent.');
    button.click();
    // Confirm that the message actually left: composer cleared or the AI started generating.
    for (let i = 0; i < 40; i++) {
      await sleep(150);
      const c = getComposer();
      if (generating() || !c || !inserted(c, text)) return;
    }
    throw new Error('Send was clicked but the message does not seem to have been sent.');
  }
  function disarm() {
    if (watch?.timer) clearInterval(watch.timer);
    watch = null;
  }
  function error(sessionId, message) {
    browser.runtime.sendMessage({ kind: 'PONG_ERROR', sessionId, message }).catch(() => {});
  }
  function tick() {
    if (!watch || watch.sending) return;
    const w = watch;
    if (pageKey() !== w.url) { error(w.sessionId, 'The tab switched to another chat.'); disarm(); return; }
    if (Date.now() - w.started > TIMEOUT_MS) {
      error(w.sessionId, 'No finished answer within five minutes.'); disarm(); return;
    }
    const { count, text } = latestAssistant();
    const isNew = count > w.baseCount || (text && text !== w.baseline);
    if (!isNew || !text || text.length < 4 || generating()) { w.seen = ''; w.since = 0; return; }
    if (text !== w.seen) { w.seen = text; w.since = Date.now(); return; }
    if (Date.now() - w.since < STABLE_MS) return;
    w.sending = true;
    disarm(); // exactly one response per delivery; no echo loops
    browser.runtime.sendMessage({ kind: 'PONG_REPLY', sessionId: w.sessionId, reply: text })
      .catch(() => {});
  }
  browser.runtime.onMessage.addListener(msg => {
    if (msg?.kind === 'PONG_PING') return Promise.resolve({ ok: true, provider, url: pageKey() });
    if (msg?.kind === 'PONG_DISARM') { disarm(); return Promise.resolve({ ok: true }); }
    if (msg?.kind !== 'PONG_DELIVER') return undefined; // let other listeners answer
    return (async () => {
      if (!msg.sessionId || pageKey() !== msg.expectedUrl) {
        throw new Error('Wrong conversation. Open the right chat and try again.');
      }
      disarm();
      const w = { sessionId: msg.sessionId, url: msg.expectedUrl, baseline: '', baseCount: 0,
        seen: '', since: 0, started: Date.now(), sending: false, timer: null };
      watch = w;
      try {
        // If the AI is still writing an earlier answer, wait (max 90 s) instead of failing.
        for (let i = 0; generating() && i < 450; i++) await sleep(200);
        if (watch !== w) throw new Error('The session was stopped.');
        if (generating()) throw new Error('The AI is still writing an earlier answer. Wait until it is done.');
        // Record the previous completed answer before sending, so no old answer is relayed.
        const base = latestAssistant();
        w.baseline = base.text; w.baseCount = base.count;
        await fillAndSend(msg.text);
        if (watch === w) w.timer = setInterval(tick, 800);
        return { ok: true };
      } catch (e) {
        if (watch === w) disarm();
        error(w.sessionId, e.message);
        throw e;
      }
    })();
  });
})();
