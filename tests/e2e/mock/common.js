// Shared mock behaviour: answers stream with requestAnimationFrame, so they pause in a hidden tab like the real sites.
window.__got = [];
window.__log = [];
function streamInto(el, full, done) {
  let i = 0, last = 0;
  function step(ts) {
    if (ts - last > 60) { last = ts; i += 18; el.textContent = full.slice(0, i); }
    if (i < full.length) requestAnimationFrame(step); else done();
  }
  requestAnimationFrame(step);
}
function replyFor(name, text) {
  const n = window.__got.length;
  const final = /LAST message/.test(text);
  const heard = [...text.matchAll(/— (\w+):/g)].map(m => m[1]);
  if (final) return `FINAL ANSWER: ${name} sums up what the group agreed (${heard.join(', ') || 'nobody'} were heard). Learn with 30 minutes a day, a tutor twice a week and Spanish podcasts.`;
  return `${name} reply ${n}: I heard ${heard.join(', ') || 'nobody yet'}. I agree on daily practice and add one concrete step: shadowing podcasts for 15 minutes. ` + 'More detail. '.repeat(8);
}
