/* Dependency-free utilities shared by background and unit tests. */
(function (root) {
  'use strict';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || lo));
  const clean = (v) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const providerForUrl = (url) => {
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:') return null;
      if (['chatgpt.com', 'chat.openai.com'].includes(u.hostname) && /^\/(?:g\/[A-Za-z0-9_-]+\/)?c\/[A-Za-z0-9_-]+/.test(u.pathname)) return 'chatgpt';
      if (u.hostname === 'claude.ai' && /^\/chat\/[A-Za-z0-9_-]+/.test(u.pathname)) return 'claude';
    } catch { /* invalid */ }
    return null;
  };
  const canonical = (url) => { const u = new URL(url); return u.origin + u.pathname; };
  function compact(text, limit) {
    const max = clamp(limit, 280, 8000);
    const input = clean(text);
    if (input.length <= max) return { text: input, clipped: false };
    // Extractive: keep the opening instructions and closing recommendations.
    // The output is NOT a lossless summary; make omissions explicit.
    const prefix = Math.floor((max - 76) * 0.56);
    const suffix = Math.max(60, max - 76 - prefix);
    return {
      text: input.slice(0, prefix).trimEnd() + '\n\n[… middle text left out to save tokens …]\n\n' + input.slice(-suffix).trimStart(),
      clipped: true
    };
  }
  function updateMemory(oldMemory, reply, maxChars) {
    const max = clamp(maxChars, 200, 2200);
    const source = clean(reply).replace(/```[\s\S]*?```/g, '[kodblock]');
    const lines = source.split(/(?<=[.!?])\s+|\n+/g).filter(Boolean);
    const decisions = lines.filter(s => /\b(beslut|vi gör|vi ska|föreslår|nästa steg|viktigt|återstår|behöver|decision|decide|next step|we will|propose|suggest|important|remaining|problem|need|todo|agreed|must)\b/i.test(s));
    const shortlist = [...decisions.slice(-3), ...lines.slice(-2)];
    const unique = [...new Set(shortlist.map(s => clean(s).slice(0, 240)))].filter(Boolean);
    const fresh = unique.join(' • ');
    return compact([oldMemory, fresh].filter(Boolean).join(' • '), max).text;
  }
  function makeInitial(mission, recipient) {
    return `PONG · SHARED TASK\nYou are working with another AI through the user's local Firefox add-on. The other AI only gets a short extract of your answer, so end with a clear conclusion and next step. Do not repeat earlier reasoning.\n\nTASK:\n${clean(mission)}\n\nStart with your best solution or a first concrete step. Name any uncertainty. [Recipient: ${recipient}]`;
  }
  function makeRelay({ from, to, turn, mission, memory, reply, replyChars, memoryChars }) {
    const extracted = compact(reply, replyChars);
    const remembered = compact(memory, memoryChars);
    return {
      body: `PONG · MESSAGE ${turn} · ${from.toUpperCase()} → ${to.toUpperCase()}\n` +
        `SHARED TASK: ${compact(mission, 480).text}\n` +
        (remembered.text ? `WORKING MEMORY (extracted automatically, may miss details): ${remembered.text}\n` : '') +
        `NEW ANSWER FROM ${from.toUpperCase()}:\n${extracted.text}\n\n` +
        `Your turn: answer the substance, check for weak spots, and propose one concrete next step. Be brief, avoid repeating earlier points, and address the other AI.`,
      originalChars: clean(reply).length,
      deliveredChars: extracted.text.length,
      clipped: extracted.clipped
    };
  }
  root.PongLogic = { clean, clamp, providerForUrl, canonical, compact, updateMemory, makeInitial, makeRelay };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PongLogic;
})(typeof globalThis !== 'undefined' ? globalThis : this);
