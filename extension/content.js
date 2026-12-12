/* PONG page script. Runs inside each AI chat tab.
 * It types PONG's group-chat message, presses Send, waits until the AI's answer is finished
 * and hands the answer back to the add-on. It never sends anything on its own. */
(() => {
  'use strict';
  const VERSION = '0.2.1';

  // A copy from an earlier load of the add-on (after an update or a reload) can no longer reach it.
  // Replace that copy instead of giving up, otherwise the tab only works again after a page reload.
  const prev = window.__pongContent;
  if (prev && prev.alive()) return;
  try { prev?.dispose(); } catch { /* old copy already gone */ }

  // ---------------------------------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------------------------------
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const all = (sel, root = document) => { try { return [...root.querySelectorAll(sel)]; } catch { return []; } };
  const visible = (el) => !!el && el.isConnected && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const readable = (el) => String(el?.innerText ?? el?.textContent ?? '')
    .replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  const label = (b) => `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.getAttribute('data-testid') || ''}`.trim() || norm(b.textContent);
  const ready = (b) => !!b && visible(b) && !b.hidden && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const firstVisible = (sels, root) => { for (const s of sels) { const el = all(s, root).find(visible); if (el) return el; } return null; };
  // Keep only the outermost of nested matches, in page order.
  const outermost = (els) => els.filter((el) => !els.some((o) => o !== el && o.contains(el)));
  const follows = (node, el) => !!(node.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) && !el.contains(node);
  async function waitFor(fn, ms, every = 150) {
    const end = Date.now() + ms;
    for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) return null; await sleep(every); }
  }

  // Labels in many languages: the chat sites follow the browser language (Harald's are in Swedish).
  const SEND_WORD = /(^|[^a-z])(send|submit|skicka|senden|absenden|envoyer|enviar|invia|verzend|wyślij|lähetä|odeslat|gönder|отправ)/i;
  const STOP_WORD = /(^|[^a-z])(stop|stopp|sluta|avbryt|anhalten|arrêter|detener|interromp|ferma|zatrzymaj|остановить)/i;

  // ---------------------------------------------------------------------------------------------
  // Site adapters. Prefer attributes over button labels: labels change with the language.
  // done(el): true = the site says this answer is finished, false = still writing, null = unknown.
  // generating(): true/false when the site shows it, null when unknown.
  // ---------------------------------------------------------------------------------------------
  const SITES = {
    chatgpt: {
      hosts: ['chatgpt.com', 'chat.openai.com'],
      composer: ['textarea[name="prompt"]', '#prompt-textarea[contenteditable="true"]', '[data-octane-lexical-host] [contenteditable="true"]', '#prompt-textarea', 'form div.ProseMirror[contenteditable="true"]'],
      sendButton() {
        const b = all('button[data-composer-submit]').find(visible);
        if (b) return ready(b) && !(b.dataset.stopLabel && b.getAttribute('aria-label') === b.dataset.stopLabel) ? b : null;
        return ['button[data-testid="send-button"]', 'button#composer-submit-button', 'button[data-testid="composer-send-button"]']
          .map((s) => all(s).find(ready)).find(Boolean) || null;
      },
      generating() {
        const b = all('button[data-composer-submit]').find(visible);
        if (b && b.dataset.stopLabel) return b.getAttribute('aria-label') === b.dataset.stopLabel;
        if (all('button[data-testid="stop-button"]').some(visible)) return true;
        return all('button[data-testid="send-button"], button#composer-submit-button').some(visible) ? false : null;
      },
      assistants: () => all('li[data-message-role="assistant"], [data-message-author-role="assistant"]'),
      text: (el) => readable(el.querySelector('[data-assistant-markdown-root]') || el.querySelector('.markdown') || el),
      done(el) {
        if (el.matches('li[data-message-role]')) return el.hasAttribute('data-message-complete');
        const turn = el.closest('article, [data-testid^="conversation-turn"]');
        if (turn && all('[data-testid="copy-turn-action-button"]', turn).length) return true;
        return null;
      },
    },
    claude: {
      hosts: ['claude.ai'],
      composer: ['div.ProseMirror[contenteditable="true"]', '[data-testid="chat-input"][contenteditable="true"]', '[data-testid="chat-input"] [contenteditable="true"]', 'fieldset [contenteditable="true"]'],
      sendButton: (c) => ['button[aria-label="Send message"]', 'button[aria-label="Send Message"]'].map((s) => all(s).find(ready)).find(Boolean) || genericSend(c),
      generating() {
        if (all('[data-is-streaming="true"]').length) return true;
        if (all('button[aria-label="Stop response"], button[aria-label="Stop Response"]').some(visible)) return true;
        return null;
      },
      assistants: () => all('div[data-is-streaming]').length ? all('div[data-is-streaming]') : all('.font-claude-response, .font-claude-message'),
      text: (el) => {
        const parts = outermost(all('.font-claude-response, .font-claude-message', el));
        return parts.length ? parts.map(readable).join('\n\n') : readable(el);
      },
      done(el) {
        const s = el.getAttribute('data-is-streaming') ?? el.closest('[data-is-streaming]')?.getAttribute('data-is-streaming');
        return s === 'false' ? true : s === 'true' ? false : null;
      },
    },
    gemini: {
      hosts: ['gemini.google.com'],
      composer: ['rich-textarea .ql-editor[contenteditable="true"]', '.ql-editor[contenteditable="true"][role="textbox"]'],
      sendButton: (c) => ['button.send-button', '.send-button-container button'].map((s) => all(s).find((b) => ready(b) && !STOP_WORD.test(label(b)))).find(Boolean) || genericSend(c),
      generating() {
        const last = all('model-response').pop();
        const md = last?.querySelector('message-content .markdown, .markdown');
        if (md?.getAttribute('aria-busy') === 'true') return true;
        if (all('button.send-button.stop, button.stop').some(visible)) return true;
        if (last?.querySelector('.response-footer.complete')) return false;
        return null;
      },
      assistants: () => all('model-response'),
      text: (el) => readable(el.querySelector('message-content .markdown') || el.querySelector('message-content') || el),
      done(el) {
        if (el.querySelector('.response-footer.complete')) return true;
        const md = el.querySelector('message-content .markdown, .markdown');
        if (md && md.getAttribute('aria-busy') === 'true') return false;
        if (md && md.getAttribute('aria-busy') === 'false' && el.querySelector('message-actions')) return true;
        return null;
      },
    },
    deepseek: {
      hosts: ['chat.deepseek.com'],
      composer: ['textarea#chat-input', 'textarea[placeholder]'],
      // DeepSeek's send control is an unlabelled icon next to toggles: pressing Enter is safer than guessing.
      enterSends: true,
      sendButton: () => null,
      generating: () => null,
      assistants: () => all('.ds-markdown').filter((el) => !el.closest('[class*="think"]')),
      text: (el) => readable(el),
      done: () => null,
    },
    grok: {
      hosts: ['grok.com'],
      composer: ['div.ProseMirror[contenteditable="true"]', 'textarea[aria-label]', 'textarea'],
      sendButton: (c) => all('button[type="submit"]').find(ready) || genericSend(c),
      generating: () => (all('button[aria-label*="Stop" i]').some(visible) ? true : null),
      assistants: () => all('.response-content-markdown, .message-bubble .prose'),
      text: (el) => readable(el),
      done: () => null,
    },
    mistral: {
      hosts: ['chat.mistral.ai'],
      composer: ['div.ProseMirror[contenteditable="true"]', 'textarea'],
      sendButton: (c) => all('button[type="submit"]').find(ready) || genericSend(c),
      generating: () => (all('button[aria-label*="Stop" i]').some(visible) ? true : null),
      assistants: () => all('[data-message-author-role="assistant"]'),
      text: (el) => readable(el.querySelector('.prose') || el),
      done: () => null,
    },
    perplexity: {
      hosts: ['www.perplexity.ai', 'perplexity.ai'],
      composer: ['#ask-input', 'div[contenteditable="true"][role="textbox"]', 'textarea'],
      sendButton: (c) => all('button[data-testid="submit-button"]').find(ready) || genericSend(c),
      generating: () => (all('button[aria-label*="Stop" i]').some(visible) ? true : null),
      assistants: () => all('[id^="markdown-content"]'),
      text: (el) => readable(el),
      done: () => null,
    },
    copilot: {
      hosts: ['copilot.microsoft.com'],
      composer: ['textarea#userInput', 'textarea'],
      sendButton: (c) => genericSend(c),
      generating: () => (all('button[aria-label*="Interrupt" i], button[aria-label*="Stop" i]').some(visible) ? true : null),
      assistants: () => all('[data-content="ai-message"]'),
      text: (el) => readable(el),
      done: () => null,
    },
  };
  const providerId = Object.keys(SITES).find((k) => SITES[k].hosts.includes(location.hostname)) || null;
  const site = providerId ? SITES[providerId] : null;

  // ---------------------------------------------------------------------------------------------
  // Generic fallbacks for a site that changed its page
  // ---------------------------------------------------------------------------------------------
  const GENERIC_COMPOSER = ['div[contenteditable="true"][role="textbox"]:not(.ql-clipboard)', 'div[contenteditable="true"]:not(.ql-clipboard)',
    'textarea:not([name="h-captcha-response"]):not([name="g-recaptcha-response"]):not([aria-hidden="true"])'];
  function getComposer() {
    return firstVisible((site?.composer || []).concat(GENERIC_COMPOSER));
  }
  // Buttons around the message box, closest container first.
  function nearbyButtons(composer) {
    let box = composer;
    for (let i = 0; i < 8 && box?.parentElement; i++) {
      box = box.parentElement;
      const found = all('button, [role="button"]', box).filter(visible);
      if (found.length && i >= 1) return found;
    }
    return [];
  }
  function genericSend(composer) {
    if (!composer) return null;
    return nearbyButtons(composer).find((b) => ready(b) && SEND_WORD.test(label(b)) && !STOP_WORD.test(label(b))) || null;
  }
  function genericGenerating(composer) {
    return !!composer && nearbyButtons(composer).some((b) => STOP_WORD.test(label(b)) && !SEND_WORD.test(label(b)));
  }
  function generatingNow() {
    const g = site?.generating?.();
    if (g === true || g === false) return g;
    return genericGenerating(getComposer()) || null;
  }
  // A window over the chat (sign-in, usage limit, announcement) locks the rest of the page.
  function blockingWindow(composer) {
    const modal = all('dialog').find((d) => { try { return d.matches(':modal'); } catch { return false; } });
    if (modal && !(composer && modal.contains(composer))) return norm(modal.innerText).slice(0, 70) || 'a window';
    if (!composer) return null;
    composer.focus();
    const focused = document.activeElement === composer || composer.contains(document.activeElement);
    const inert = composer.closest('[inert]');
    if (focused && !inert) return null;
    const win = all('[aria-modal="true"], [role="dialog"], [role="alertdialog"]').find((d) => visible(d) && !d.contains(composer));
    if (win) return norm(win.innerText).slice(0, 70) || 'a window';
    return inert ? 'a window' : null;
  }
  const isField = (el) => el.matches('textarea, input');
  const composerText = (el) => (isField(el) ? el.value : (el.innerText || el.textContent || ''));

  // ---------------------------------------------------------------------------------------------
  // Finding PONG's own message on the page. Every message starts with "PONG #token".
  // ---------------------------------------------------------------------------------------------
  const isOwnUi = (el) => !!el.closest('[contenteditable="true"], textarea, input, [data-pong-ui], script, style, template, noscript');
  function findMarker(token) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.nodeValue.includes(token) && n.parentElement && !isOwnUi(n.parentElement)) return n;
    }
    // The token can be split over several text nodes while a site formats the message (Gemini does).
    // Then take the smallest element that holds it: never a big container that also holds older answers.
    let el = document.body;
    if (!el.textContent.includes(token)) return null;
    for (;;) {
      const next = [...el.children].find((c) => !isOwnUi(c) && c.textContent.includes(token));
      if (!next) break;
      el = next;
    }
    if (el === document.body || el.querySelector('[contenteditable="true"], textarea')) return null;
    if (site && site.assistants().some((a) => el.contains(a))) return null;
    return el;
  }

  // The answer to PONG's message: the AI messages that come after it on the page.
  function readAnswer(job) {
    if (!job.marker?.isConnected) return null;
    if (site) {
      // Answers that were already on the page before PONG sent its message never count.
      let els = outermost(site.assistants()).filter((el) => !job.before.has(el));
      // And they must come after PONG's own message on the page, once that message can be found.
      els = els.filter((el) => follows(job.marker, el));
      if (els.length) {
        const text = els.map((el) => site.text(el)).filter(Boolean).join('\n\n');
        return { text, done: site.done(els[els.length - 1]), how: 'site' };
      }
      // The site's own layout was not found for a minute: the page probably changed. Fall back.
      if (!(job.marker && Date.now() - job.markerAt > 60000)) return null;
    }
    return job.marker ? genericAfter(job.marker) : null;
  }
  // Fallback: text in the page elements that follow the message row with PONG's message.
  function genericAfter(marker) {
    const composer = getComposer();
    let cur = marker.nodeType === 1 ? marker : marker.parentElement;
    for (; cur && cur !== document.body; cur = cur.parentElement) {
      if (composer && cur.contains(composer)) break;
      const sibs = [];
      for (let s = cur.nextElementSibling; s; s = s.nextElementSibling) {
        if (composer && s.contains(composer)) break;
        sibs.push(s);
      }
      const text = sibs.map(readable).filter(Boolean).join('\n\n').trim();
      if (text.length >= 12) return { text, done: null, how: 'generic' };
    }
    return null;
  }

  // ---------------------------------------------------------------------------------------------
  // Typing and sending
  // ---------------------------------------------------------------------------------------------
  // Compare without spaces and with plain quotes and dashes: editors re-flow lines and may make quotes "smart".
  const squash = (t) => String(t || '').replace(/[“”„«»″]/g, '"').replace(/[‘’‚′]/g, "'").replace(/[–—]/g, '-')
    .replace(/…/g, '...').replace(/\s+/g, '');
  const hasText = (composer, text, token) => {
    const now = squash(composerText(composer));
    return now.includes(squash(token)) && now.includes(squash(text).slice(-20));
  };
  // Take PONG's own text out of the message box again after a failed attempt. The box was empty before.
  function clearBox(composer) {
    try {
      composer.focus();
      if (isField(composer)) {
        composer.select();
        if (!document.execCommand('delete')) {
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(composer), 'value').set.call(composer, '');
          composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
        }
      } else {
        const range = document.createRange();
        range.selectNodeContents(composer);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand('delete');
      }
    } catch { /* leave it: the error message tells you to clear it */ }
  }
  function caretToEnd(el) {
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch { /* ignore */ }
  }
  async function typeInto(composer, text, token) {
    composer.focus();
    if (isField(composer)) {
      try { composer.setSelectionRange(composer.value.length, composer.value.length); } catch { /* ignore */ }
      try { document.execCommand('insertText', false, text); } catch { /* ignore */ }
      if (await waitFor(() => hasText(composer, text, token), 600)) return 'typed';
      if (norm(composer.value)) return null;
      const proto = composer instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(composer, text);
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      return (await waitFor(() => hasText(composer, text, token), 600)) ? 'value' : null;
    }
    // Rich editors (ProseMirror, Lexical, Quill): the browser's own insert command looks like real typing.
    caretToEnd(composer);
    try { document.execCommand('insertText', false, text); } catch { /* ignore */ }
    if (await waitFor(() => hasText(composer, text, token), 800)) return 'typed';
    if (norm(composerText(composer))) return null; // something went in, but not all of it: never send half a message
    // Paste, as if from the clipboard. (Not on Claude for long text: Claude turns long pastes into a file.)
    if (!(providerId === 'claude' && text.length > 3500)) {
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        composer.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      } catch { /* ignore */ }
      if (await waitFor(() => hasText(composer, text, token), 800)) return 'pasted';
      if (norm(composerText(composer))) return null;
    }
    // Last resort: write paragraphs; ProseMirror and Quill pick up changes made to their page element.
    composer.replaceChildren(...text.split('\n').map((line) => {
      const p = document.createElement('p');
      if (line) p.textContent = line; else p.appendChild(document.createElement('br'));
      return p;
    }));
    composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
    return (await waitFor(() => hasText(composer, text, token), 800)) ? 'written' : null;
  }
  function pressEnter(el) {
    el.focus();
    for (const type of ['keydown', 'keypress', 'keyup']) {
      el.dispatchEvent(new KeyboardEvent(type, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    }
  }
  // Sent = PONG's message shows up in the chat, or the message box emptied.
  const stillInBox = (text, token) => { const c = getComposer(); return !!c && hasText(c, text, token); };
  async function pressSend(composer, text, token) {
    const sent = () => !!findMarker(token) || !stillInBox(text, token);
    const find = () => (site?.sendButton ? site.sendButton(composer) : null) || genericSend(composer);
    const button = site?.enterSends ? null : await waitFor(find, 12000, 200);
    if (button) {
      button.click();
      if (await waitFor(sent, 8000)) return 'button';
    }
    if (!stillInBox(text, token)) return 'button';
    pressEnter(getComposer() || composer);
    if (await waitFor(sent, 8000)) return 'enter';
    const form = (getComposer() || composer).closest('form');
    if (form?.requestSubmit && stillInBox(text, token)) {
      try { form.requestSubmit(); } catch { /* ignore */ }
      if (await waitFor(sent, 8000)) return 'form';
    }
    throw new Error('PONG typed the message but could not press Send. Is the tab visible and are you signed in?');
  }

  // ---------------------------------------------------------------------------------------------
  // Is this tab actually drawing? A hidden tab (or a covered, minimised window) runs no frames,
  // and most chat sites then stop updating: the answer only appears once the tab is shown.
  // ---------------------------------------------------------------------------------------------
  let lastFrame = performance.now();
  let frameLoop = 0;
  function frames(on) {
    if (on && !frameLoop) {
      lastFrame = performance.now();
      const loop = () => { lastFrame = performance.now(); frameLoop = requestAnimationFrame(loop); };
      frameLoop = requestAnimationFrame(loop);
    } else if (!on && frameLoop) { cancelAnimationFrame(frameLoop); frameLoop = 0; }
  }
  const hiddenNow = () => document.visibilityState === 'hidden' || performance.now() - lastFrame > 2500;

  // ---------------------------------------------------------------------------------------------
  // Status pill on the page, so you can see what PONG is doing in this tab.
  // ---------------------------------------------------------------------------------------------
  let pillHost = null, pillText = null, pillTimer = 0;
  function pill(text, tone = 'run', autoHideMs = 0) {
    try {
      if (!pillHost) {
        pillHost = document.createElement('pong-status');
        pillHost.setAttribute('data-pong-ui', '');
        const root = pillHost.attachShadow({ mode: 'open' });
        const css = `:host{all:initial;position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647}
          .p{display:flex;align-items:center;gap:10px;font:500 13px/1.3 system-ui,-apple-system,Segoe UI,sans-serif;color:#f5efe2;background:#14110c;border:1px solid #6b5a33;border-radius:999px;padding:7px 8px 7px 12px;box-shadow:0 6px 24px rgba(0,0,0,.35);max-width:min(640px,92vw)}
          .p[data-tone=ok]{border-color:#5f8f5a}.p[data-tone=err]{border-color:#a5483e}
          b{color:#d8b56a;font-weight:700;letter-spacing:.02em}
          span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
          button{font:600 12px system-ui,sans-serif;color:#14110c;background:#d8b56a;border:0;border-radius:999px;padding:4px 10px;cursor:pointer}
          button[hidden]{display:none}`;
        // A constructed style sheet is not blocked by a strict page policy; older engines get a style element.
        try {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(css);
          root.adoptedStyleSheets = [sheet];
        } catch {
          const style = document.createElement('style');
          style.textContent = css;
          root.appendChild(style);
        }
        const box = document.createElement('div');
        box.className = 'p';
        box.setAttribute('role', 'status');
        box.setAttribute('aria-live', 'polite');
        const brand = document.createElement('b');
        brand.textContent = 'PONG';
        const stop = document.createElement('button');
        stop.type = 'button';
        stop.textContent = 'Stop';
        box.append(brand, document.createElement('span'), stop);
        root.appendChild(box);
        root.querySelector('button').addEventListener('click', () => {
          talk({ kind: 'PONG_STOP' }).catch(() => {});
          pill('Stopped.', 'ok', 4000);
        });
        pillText = root;
        (document.documentElement || document.body).appendChild(pillHost);
      }
      const box = pillText.querySelector('.p');
      box.dataset.tone = tone;
      pillText.querySelector('span').textContent = text;
      pillText.querySelector('button').hidden = tone !== 'run';
      clearTimeout(pillTimer);
      if (autoHideMs) pillTimer = setTimeout(() => { pillHost?.remove(); pillHost = null; }, autoHideMs);
    } catch { /* the page blocks it: the popup still shows the status */ }
  }

  // ---------------------------------------------------------------------------------------------
  // Talking to the add-on
  // ---------------------------------------------------------------------------------------------
  const alive = () => { try { return !!browser?.runtime?.id; } catch { return false; } };
  async function talk(msg, tries = 1) {
    for (let i = 0; ; i++) {
      try { return await browser.runtime.sendMessage(msg); } catch (e) {
        if (!alive()) { pill('PONG was updated or reloaded. Reload this tab once.', 'err'); throw e; }
        if (i + 1 >= tries) throw e;
        await sleep(800 * (i + 1));
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // One job = one PONG message in this tab: type it, send it, wait for the finished answer.
  // ---------------------------------------------------------------------------------------------
  const NO_START_MS = 150000;   // the AI shows nothing at all for 2.5 minutes
  const MAX_MS = 20 * 60000;    // a single answer may take long (thinking models), but not forever
  const STABLE_MS = 4500;       // unknown sites: text unchanged this long and no stop button = finished
  const VALVE_MS = 90000;       // text unchanged for 1.5 minutes counts as finished, whatever the page says
  let job = null;

  function stopJob(message, tone = 'ok', hideAfter = 6000) {
    if (job) job.cancelled = true;
    job = null;
    frames(false);
    if (message) pill(message, tone, hideAfter);
  }
  async function fail(j, message) {
    if (job !== j) return;
    stopJob(message, 'err', 0);
    await talk({ kind: 'PONG_ERROR', sessionId: j.sessionId, token: j.token, message }, 3).catch(() => {});
  }

  async function watch(j) {
    let lastText = null, changedAt = Date.now(), reportedAt = 0, reported = '';
    for (;;) {
      await sleep(700);
      if (job !== j) return;
      // Prefer the exact text of PONG's message; a fallback element is upgraded once the text shows up.
      if (!j.marker || !j.marker.isConnected || !j.marker.textContent.includes(j.token) || j.marker.nodeType !== Node.TEXT_NODE) {
        const m = findMarker(j.token);
        j.marker = m;
        if (m && !j.markerAt) j.markerAt = Date.now();
      }
      const ans = readAnswer(j);
      const text = ans?.text || '';
      if (text !== lastText) { lastText = text; changedAt = Date.now(); }
      const writing = generatingNow();
      const hidden = hiddenNow();
      const now = Date.now();
      const phase = text ? 'writing' : 'waiting';
      const status = hidden ? 'hidden' : phase;
      if (status !== reported || now - reportedAt > 4000) {
        reported = status; reportedAt = now;
        talk({ kind: 'PONG_PROGRESS', sessionId: j.sessionId, token: j.token, phase, chars: text.length, hidden }).catch(() => {});
        pill(hidden ? `${j.name}: paused while this tab is hidden. Keep it visible.` :
          text ? `${j.name} is answering · ${text.length.toLocaleString()} characters` : `Waiting for ${j.name} to answer…`);
      }
      if (text) {
        const stable = now - changedAt;
        const finished = (ans.done === true && (writing !== true || stable >= 5000) && stable >= 1200)
          || (ans.done === null && writing !== true && stable >= (ans.how === 'generic' ? STABLE_MS * 2 : STABLE_MS))
          || stable >= VALVE_MS;
        if (finished) return deliverAnswer(j, text);
      } else if (now - j.sentAt > NO_START_MS && writing !== true) {
        return fail(j, `${j.name} has not started answering. Maybe a usage limit, a sign-in or a captcha is waiting in that tab.`);
      }
      if (now - j.sentAt > MAX_MS) return fail(j, `No finished answer from ${j.name} within 20 minutes.`);
    }
  }
  async function deliverAnswer(j, text) {
    pill(`${j.name} is done. Passing the answer on…`, 'run');
    try {
      const res = await talk({ kind: 'PONG_REPLY', sessionId: j.sessionId, token: j.token, text }, 6);
      if (job === j) stopJob(res?.next ? `Answer passed to ${res.next}.` : res?.finished ? 'Done: the group reached its final answer.' : 'Answer handed over.', 'ok', 8000);
    } catch (e) {
      if (job === j) stopJob(`Could not hand the answer over: ${e.message}`, 'err', 0);
    }
  }

  async function startJob(msg) {
    if (job) stopJob();
    const earlier = site ? outermost(site.assistants()) : [];
    const j = { sessionId: msg.sessionId, token: msg.token, name: msg.name || 'This AI', marker: null, markerAt: 0,
      before: new WeakSet(earlier), baseCount: earlier.length, sentAt: 0, cancelled: false };
    job = j;
    frames(true);
    pill(`Typing message ${msg.turn || ''} for ${j.name}…`.replace('  ', ' '));
    // Wait while the AI is still writing something else (max one minute).
    if (await waitFor(() => generatingNow() !== true, 60000, 400) === null) throw new Error(`${j.name} is still writing an earlier answer.`);
    const composer = await waitFor(getComposer, 15000, 250);
    const blocked = blockingWindow(composer);
    if (blocked) throw new Error(`${j.name} shows a window over the chat ("${blocked}"). Close it in that tab, then start again.`);
    if (!composer) throw new Error(`Cannot find the message box in ${j.name}. Are you signed in, and is a chat open in that tab?`);
    if (norm(composerText(composer))) throw new Error(`${j.name}'s message box already has text in it. Clear it so nothing wrong is sent.`);
    const how = await typeInto(composer, msg.text, msg.token);
    if (!how) {
      clearBox(composer);
      throw new Error(`Could not type into ${j.name}'s message box. Nothing was sent.`);
    }
    if (job !== j) { clearBox(composer); throw new Error('Stopped.'); }
    let via;
    try {
      via = await pressSend(composer, msg.text, msg.token);
    } catch (e) {
      if (stillInBox(msg.text, msg.token)) clearBox(getComposer() || composer);
      throw e;
    }
    j.sentAt = Date.now();
    j.marker = findMarker(j.token);
    if (j.marker) j.markerAt = Date.now();
    pill(`Sent to ${j.name}. Waiting for the answer…`);
    watch(j).catch((e) => fail(j, String(e?.message || e)));
    return { ok: true, typed: how, sent: via };
  }

  // After a reload of the page: find PONG's message again and keep waiting for the answer to it.
  async function resumeJob(msg) {
    if (job && job.token === msg.token) return { ok: true, already: true };
    const marker = await waitFor(() => findMarker(msg.token), 20000, 500);
    if (!marker) return { ok: false, found: false };
    if (job && job.token === msg.token) return { ok: true, already: true };
    if (job) stopJob();
    const j = { sessionId: msg.sessionId, token: msg.token, name: msg.name || 'This AI', marker, markerAt: Date.now(),
      before: new WeakSet(), baseCount: 0, sentAt: Date.now(), cancelled: false };
    job = j;
    frames(true);
    watch(j).catch((e) => fail(j, String(e?.message || e)));
    return { ok: true, found: true };
  }

  function onMessage(msg) {
    if (!msg || typeof msg !== 'object') return undefined;
    switch (msg.kind) {
      case 'PONG_PING':
        return Promise.resolve({ ok: true, version: VERSION, provider: providerId, busy: !!job, token: job?.token || null,
          composer: !!getComposer(), hidden: hiddenNow() });
      case 'PONG_DELIVER':
        return (async () => {
          try { return await startJob(msg); } catch (e) {
            stopJob(`Problem: ${e.message}`, 'err', 0);
            throw e;
          }
        })();
      case 'PONG_RESUME':
        return resumeJob(msg);
      case 'PONG_END':
        stopJob(msg.text || '', msg.tone || 'ok', 8000);
        return Promise.resolve({ ok: true });
      default:
        return undefined;
    }
  }
  browser.runtime.onMessage.addListener(onMessage);

  window.__pongContent = {
    version: VERSION,
    alive,
    dispose() { stopJob(); pillHost?.remove(); },
    // For tests and debugging in the page console: what PONG can see on this page right now.
    probe() {
      const c = getComposer();
      return { provider: providerId, composer: c ? c.tagName.toLowerCase() : null, sendReady: !!(c && (site?.sendButton ? site.sendButton(c) : genericSend(c))),
        generating: generatingNow(), assistants: site ? outermost(site.assistants()).length : null, hidden: hiddenNow(), busy: !!job };
    },
  };
})();
