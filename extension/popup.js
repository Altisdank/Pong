(() => {
  'use strict';
  // Opened as a plain file (for example straight out of the zip): there is no add-on behind the page.
  if (typeof browser === 'undefined' || !browser.runtime?.id) {
    const n = document.getElementById('notice');
    n.textContent = 'This page only works inside the installed add-on. Firefox: open about:debugging, choose This Firefox, press Load Temporary Add-on and pick the zip file. Chrome: open chrome://extensions, turn on Developer mode, press Load unpacked and pick the unzipped folder. Then click the PONG icon in the toolbar.';
    n.hidden = false;
    document.getElementById('start').disabled = true;
    return;
  }
  const $ = (id) => document.getElementById(id);
  const L = globalThis.PongLogic;
  const SLOTS = 4;
  const selected = ['', '', '', ''];
  const slotEl = (i) => $('slot' + i);
  let lastSession = null;

  // Firefox may leave the site permissions ungranted until you allow them.
  function selectedOrigins() {
    return [...new Set(chosen().map(({ slot }) => slotEl(slot).selectedOptions[0].dataset.origin))];
  }
  async function checkAccess() {
    const origins = selectedOrigins();
    let ok = true;
    try { ok = !origins.length || await browser.permissions.contains({ origins }); } catch { /* Chrome grants them at install */ }
    $('access').hidden = ok;
    return ok;
  }
  async function grant() {
    try {
      const ok = await browser.permissions.request({ origins: selectedOrigins() });
      await checkAccess();
      notify(ok ? 'Access granted. Reload the AI tabs once.' : 'Access denied. Allow the selected sites to start.');
    } catch (e) { notify(e.message); }
  }
  // Paywall hook: shows nothing while license.js has enabled: false.
  async function showLicense() {
    const lic = await globalThis.PongLicense?.status();
    if (!lic || lic.mode === 'free' || lic.mode === 'paid') return;
    $('trial').hidden = false;
    $('trial').textContent = lic.mode === 'trial' ? `Trial: ${lic.daysLeft} day(s) left.` : 'The trial has ended. Buy a licence to continue.';
  }
  function notify(message = '') {
    $('notice').textContent = message;
    $('notice').hidden = !message;
  }

  async function refreshTabs() {
    for (let i = 0; i < SLOTS; i++) {
      if (slotEl(i).options.length) selected[i] = slotEl(i).value;
    }
    const tabs = (await browser.tabs.query({})).filter((t) => L.providerForUrl(t.url));
    for (let i = 0; i < SLOTS; i++) {
      const select = slotEl(i);
      select.replaceChildren();
      const none = document.createElement('option');
      none.value = '';
      none.textContent = !tabs.length ? 'Open an AI chat in a tab first' : i < 2 ? 'Choose a chat' : 'None';
      select.appendChild(none);
      for (const tab of tabs) {
        const option = document.createElement('option');
        option.value = String(tab.id);
        option.dataset.origin = 'https://' + new URL(tab.url).hostname + '/*';
        option.textContent = `${L.providerName(L.providerForUrl(tab.url))}: ${tab.title || 'New chat'}`.slice(0, 64);
        select.appendChild(option);
      }
      if (selected[i] && tabs.some((t) => String(t.id) === selected[i])) select.value = selected[i];
    }
    // First visit: fill AI 1, 2, 3 and 4 with the open AI tabs, one per site where possible.
    if (![0, 1, 2, 3].some((i) => slotEl(i).value) && tabs.length >= 2) {
      const pick = [];
      for (const t of tabs) if (!pick.some((p) => L.providerForUrl(p.url) === L.providerForUrl(t.url))) pick.push(t);
      for (const t of tabs) if (pick.length < 2 && !pick.includes(t)) pick.push(t);
      pick.slice(0, 4).forEach((t, i) => { slotEl(i).value = String(t.id); });
    }
    updateStart();
  }
  function chosen() {
    const out = [];
    for (let i = 0; i < SLOTS; i++) {
      const v = Number(slotEl(i).value);
      if (v) out.push({ slot: i, id: v, label: slotEl(i).selectedOptions[0]?.textContent.split(':')[0] || `AI ${i + 1}` });
    }
    return out;
  }
  function updateStart() {
    checkAccess();
    const sel = $('startIndex');
    const keep = sel.value;
    const list = chosen();
    sel.replaceChildren();
    list.forEach((c, k) => { const o = document.createElement('option'); o.value = String(k); o.textContent = `AI ${c.slot + 1}, ${c.label}`; sel.appendChild(o); });
    if (!list.length) { const o = document.createElement('option'); o.value = '0'; o.textContent = 'AI 1'; sel.appendChild(o); }
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
  }

  // What is happening right now, in one line.
  function nowLine(s) {
    if (!s || s.status === 'idle') return 'Waiting for a task.';
    if (s.status === 'done') return `Done: ${s.turn} messages. Final answer from ${s.finalFrom}.`;
    if (s.status === 'error') return `Stopped: ${s.error || 'something went wrong.'}`;
    if (s.status === 'stopped') return `Stopped after ${s.turn} messages.`;
    if (s.status === 'interrupted') return 'Interrupted by a browser restart or an update. Start again.';
    const p = s.pending;
    const who = p ? s.slots?.[p.slot]?.name : '';
    if (!p) return 'Passing the answer on…';
    if (p.hidden) return `${who} is paused: its tab is hidden. Keep the browser window visible.`;
    if (p.phase === 'typing') return `Typing message ${p.turn} into ${who}…`;
    if (p.phase === 'writing') return `${who} is answering · ${Number(p.chars || 0).toLocaleString('en-US')} characters`;
    return `Waiting for ${who} to answer…`;
  }
  function render(s) {
    lastSession = s;
    const running = s?.status === 'running';
    $('start').disabled = running;
    $('stop').disabled = !running;
    for (let i = 0; i < SLOTS; i++) slotEl(i).disabled = running;
    const cls = running ? ' running' : s?.status === 'error' ? ' error' : s?.status === 'done' ? ' done' : '';
    $('stateBadge').className = 'state-badge' + cls;
    $('stateLabel').textContent = running ? 'Running' : s?.status === 'error' ? 'Error' : s?.status === 'done' ? 'Done' : s?.status === 'interrupted' ? 'Interrupted' : 'Idle';
    $('counter').textContent = `${s?.turn || 0} / ${s?.maxTurns || Number($('maxTurns').value)} messages`;
    const now = $('now');
    now.textContent = nowLine(s);
    now.className = 'log__now' + (running ? ' is-live' : s?.status === 'error' ? ' is-err' : '');
    const list = $('activityBody');
    list.replaceChildren();
    for (const entry of (s?.log || []).slice(-6).reverse()) {
      const line = document.createElement('div');
      line.textContent = entry.text;
      if (entry.tone) line.className = 'is-' + entry.tone;
      list.appendChild(line);
    }
    const done = s?.status === 'done' && s.final;
    $('finalBox').hidden = !done;
    if (done) {
      $('finalFrom').textContent = `Final answer from ${s.finalFrom}`;
      $('finalText').textContent = s.final;
    }
  }
  async function status() {
    const result = await browser.runtime.sendMessage({ kind: 'PONG_GET' });
    if (result?.ok) render(result.session);
  }
  async function start() {
    notify();
    $('start').disabled = true;
    try {
      const list = chosen();
      if (list.length < 2) throw Error('Choose at least two AI chats. Open each AI in its own tab first.');
      if (new Set(list.map((c) => c.id)).size !== list.length) throw Error('Choose a different tab for each AI.');
      if (!(await checkAccess())) throw Error('Press “Grant access” first.');
      if ($('mission').value.trim().length < 5) throw Error('Write a topic or task of at least 5 characters.');
      const data = await browser.runtime.sendMessage({
        kind: 'PONG_START', tabIds: list.map((c) => c.id), mission: $('mission').value,
        startIndex: Number($('startIndex').value) || 0,
        maxTurns: Number($('maxTurns').value),
        replyChars: Number($('replyChars').value),
        follow: $('follow').checked,
      });
      if (!data?.ok) throw Error(data?.error || 'Could not start.');
      render(data.session);
    } catch (e) { notify(e.message); await status().catch(() => {}); }
  }
  async function stop() {
    try { await browser.runtime.sendMessage({ kind: 'PONG_STOP' }); await status(); } catch (e) { notify(e.message); }
  }
  async function copyFinal() {
    try {
      await navigator.clipboard.writeText(lastSession?.final || '');
      $('copy').textContent = 'Copied';
      setTimeout(() => { $('copy').textContent = 'Copy'; }, 1600);
    } catch {
      const range = document.createRange();
      range.selectNodeContents($('finalText'));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      notify('Press Ctrl+C (Cmd+C on a Mac) to copy the selected answer.');
    }
  }
  async function clear() {
    await browser.runtime.sendMessage({ kind: 'PONG_CLEAR' });
    notify();
    await status();
  }

  $('start').addEventListener('click', start);
  $('stop').addEventListener('click', stop);
  $('grant').addEventListener('click', grant);
  $('copy').addEventListener('click', copyFinal);
  $('clear').addEventListener('click', () => clear().catch((e) => notify(e.message)));
  $('maxTurns').addEventListener('change', () => { if (lastSession?.status !== 'running') $('counter').textContent = `0 / ${$('maxTurns').value} messages`; });
  $('refresh').addEventListener('click', () => refreshTabs().catch((e) => notify(e.message)));
  for (let i = 0; i < SLOTS; i++) slotEl(i).addEventListener('change', updateStart);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.pongSession) render(changes.pongSession.newValue);
  });
  // While the popup is open it also asks the add-on to check on a tab that went quiet.
  setInterval(() => { if (lastSession?.status === 'running') status().catch(() => {}); }, 5000);

  async function init() {
    const result = await browser.runtime.sendMessage({ kind: 'PONG_GET' });
    const s = result?.session;
    if (s?.mission) $('mission').value = s.mission;
    if (s?.maxTurns && [...$('maxTurns').options].some((o) => o.value === String(s.maxTurns))) $('maxTurns').value = String(s.maxTurns);
    if (s?.replyChars && [...$('replyChars').options].some((o) => o.value === String(s.replyChars))) $('replyChars').value = String(s.replyChars);
    if (typeof s?.follow === 'boolean') $('follow').checked = s.follow;
    if (Array.isArray(s?.slots)) s.slots.forEach((x, i) => { if (i < SLOTS) selected[i] = String(x.id); });
    if (result?.ok) render(s);
    await showLicense();
    await refreshTabs();
    if (Number.isInteger(s?.first)) $('startIndex').value = String(s.first);
  }
  init().catch((e) => notify('Could not connect to the add-on: ' + e.message));
})();
