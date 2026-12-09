/* PONG shared logic: which sites are supported and how group-chat messages are written.
 * No browser APIs here, so the unit tests can load this file directly. */
(function (root) {
  'use strict';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || lo));
  // Tidy line endings and blank lines but keep indentation, so code in an answer survives the handover.
  const clean = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

  // The AI chat sites PONG can join. Any page on these hosts can be picked: a fresh new chat works too.
  const PROVIDERS = [
    { id: 'chatgpt', name: 'ChatGPT', hosts: ['chatgpt.com', 'chat.openai.com'] },
    { id: 'claude', name: 'Claude', hosts: ['claude.ai'] },
    { id: 'gemini', name: 'Gemini', hosts: ['gemini.google.com'] },
    { id: 'deepseek', name: 'DeepSeek', hosts: ['chat.deepseek.com'] },
    { id: 'grok', name: 'Grok', hosts: ['grok.com'] },
    { id: 'mistral', name: 'Mistral', hosts: ['chat.mistral.ai'] },
    { id: 'perplexity', name: 'Perplexity', hosts: ['www.perplexity.ai', 'perplexity.ai'] },
    { id: 'copilot', name: 'Copilot', hosts: ['copilot.microsoft.com'] },
  ];
  const HOSTS = PROVIDERS.flatMap(p => p.hosts.map(h => `https://${h}/*`));
  const providerForHost = (host) => PROVIDERS.find(p => p.hosts.includes(host)) || null;
  const providerName = (id) => (PROVIDERS.find(p => p.id === id) || { name: id }).name;
  // Pages that are clearly not a chat (sign-in, settings) are left out of the list.
  const NOT_A_CHAT = /^\/(?:login|signin|sign_in|sign-in|auth|logout|settings|account|upgrade|pricing)(?:\/|$)/i;
  const providerForUrl = (url) => {
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:') return null;
      const p = providerForHost(u.hostname);
      if (p && !NOT_A_CHAT.test(u.pathname)) return p.id;
    } catch { /* invalid */ }
    return null;
  };
  const canonical = (url) => { const u = new URL(url); return u.origin + u.pathname; };

  // Keep the start and the end of a long answer: that is where the proposal and the conclusion usually are.
  function compact(text, limit) {
    const max = clamp(limit, 200, 12000);
    const input = clean(text);
    if (input.length <= max) return { text: input, clipped: false };
    const note = '\n\n[… PONG left out the middle to keep the message short …]\n\n';
    const room = Math.max(120, max - note.length);
    const head = Math.floor(room * 0.55);
    const tail = room - head;
    return { text: input.slice(0, head).trimEnd() + note + input.slice(-tail).trimStart(), clipped: true };
  }
  const listJoin = (names) => names.length <= 1 ? (names[0] || '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

  // A short tag that makes PONG's own message easy to find again on the page.
  function makeToken(random = Math.random) {
    const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
    let t = '';
    for (let i = 0; i < 5; i++) t += abc[Math.floor(random() * abc.length)];
    return `#${t}`;
  }

  /**
   * One group-chat message to one AI.
   * messages: what the others said since this AI last spoke, oldest first: [{ name, text }].
   */
  function makeTurn({ token, turn, maxTurns, to, names, mission, intro, messages = [], final = false, next = '', replyChars = 1500 }) {
    const others = names.filter(n => n !== to);
    const head = `PONG ${token} · group chat · message ${turn} of ${maxTurns} · to ${to}`;
    const parts = [head];
    if (intro) {
      parts.push(`You are ${to} in a group chat with ${listJoin(others)}. A browser add-on called PONG passes the messages between you, one AI at a time, in this order: ${names.join(' → ')}. ` +
        'Together you should reach the best possible answer to the task. Be concrete, build on good points, correct mistakes and say clearly where you agree. ' +
        'Keep each message under about 250 words and answer in the same language as the task.');
      parts.push(`TASK:\n${clean(mission)}`);
    } else {
      parts.push(`TASK (reminder): ${compact(mission, 400).text}`);
    }
    if (messages.length) {
      const budget = clamp(replyChars, 200, 6000);
      const lines = messages.map((m, i) => {
        const limit = i === messages.length - 1 ? budget : Math.max(400, Math.floor(budget / 2));
        return `— ${m.name}:\n${compact(m.text, limit).text}`;
      });
      parts.push(`NEW IN THE GROUP CHAT:\n\n${lines.join('\n\n')}`);
    }
    if (final) {
      parts.push(`Your turn, ${to}. This is the LAST message of the chat. Write the group's final answer: the best answer you all agree on, complete and ready to use. Begin your answer with FINAL ANSWER:`);
    } else if (!messages.length) {
      parts.push(`You start, ${to}: give your best answer to the task. ${next ? `${next} speaks next.` : ''}`.trim());
    } else {
      parts.push(`Your turn, ${to}: respond to the others, fix what is wrong, add what is missing and say where you agree. ${next ? `${next} speaks next.` : ''}`.trim());
    }
    return parts.join('\n\n');
  }

  root.PongLogic = { PROVIDERS, HOSTS, providerForHost, providerName, providerForUrl, canonical, clean, clamp, compact, listJoin, makeToken, makeTurn };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PongLogic;
})(typeof globalThis !== 'undefined' ? globalThis : this);
