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
  const $ = id => document.getElementById(id);
  const L = globalThis.PongLogic;
  const SLOTS = 4;
  let selected = ['', '', '', ''];
  const HOSTS = L.HOSTS;
  const slotEl = i => $('slot' + i);
  // Firefox may leave MV3 host permissions ungranted until the user allows them.
  async function checkAccess() {
    let ok = true;
    try { ok = await browser.permissions.contains({ origins: HOSTS }); } catch {}
    $('access').hidden = ok;
    return ok;
  }
  async function grant() {
    try {
      const ok = await browser.permissions.request({ origins: HOSTS });
      await checkAccess();
      if (ok) notify('Access granted. Reload the chat tabs once.');
    } catch (e) { notify(e.message); }
  }
  // Paywall hook: shows nothing while license.js has enabled: false.
  async function showLicense() {
    const lic = await globalThis.PongLicense?.status();
    if (!lic || lic.mode === 'free' || lic.mode === 'paid') return;
    $('trial').hidden = false;
    $('trial').textContent = lic.mode === 'trial'
      ? `Trial: ${lic.daysLeft} day(s) left.`
      : 'The trial has ended. Buy a licence to continue.';
  }
  function notify(message = '') {
    $('notice').textContent = message;
    $('notice').hidden = !message;
  }
  async function refreshTabs() {
    for (let i = 0; i < SLOTS; i++) selected[i] = slotEl(i).value || selected[i];
    const tabs = (await browser.tabs.query({})).filter(t => L.providerForUrl(t.url));
    for (let i = 0; i < SLOTS; i++) {
      const select = slotEl(i);
      select.replaceChildren();
      const none = document.createElement('option'); none.value = '';
      none.textContent = !tabs.length ? 'No open AI chat found' : i < 2 ? 'Choose a chat' : 'None';
      select.appendChild(none);
      for (const tab of tabs) {
        const option = document.createElement('option'); option.value = String(tab.id);
        option.textContent = `${L.providerName(L.providerForUrl(tab.url))}: ${(tab.title || 'Untitled chat')}`.slice(0, 60);
        select.appendChild(option);
      }
      if (selected[i] && tabs.some(t => String(t.id) === selected[i])) select.value = selected[i];
    }
    // first visit: fill AI 1 and AI 2 with the first two different chats
    if (!slotEl(0).value && !slotEl(1).value && tabs.length >= 2) { slotEl(0).value = String(tabs[0].id); slotEl(1).value = String(tabs[1].id); }
    updateStart();
  }
  function chosen() {
    const out = [];
    for (let i = 0; i < SLOTS; i++) { const v = Number(slotEl(i).value); if (v) out.push({ slot: i, id: v, label: slotEl(i).selectedOptions[0]?.textContent.split(':')[0] || 'AI ' + (i + 1) }); }
    return out;
  }
  function updateStart() {
    const sel = $('startIndex'), keep = sel.value, list = chosen();
    sel.replaceChildren();
    list.forEach((c, k) => { const o = document.createElement('option'); o.value = String(k); o.textContent = `AI ${c.slot + 1}, ${c.label}`; sel.appendChild(o); });
    if (!list.length) { const o = document.createElement('option'); o.value = '0'; o.textContent = 'AI 1'; sel.appendChild(o); }
    if ([...sel.options].some(o => o.value === keep)) sel.value = keep;
  }
  function render(session) {
    if (session && session.status !== 'running' && session.maxTurns && session.maxTurns !== Number($('maxTurns').value)) session = { ...session, maxTurns: Number($('maxTurns').value), turns: 0 };
    const running = session?.status === 'running';
    $('start').disabled = running;
    $('stop').disabled = !running;
    $('stateBadge').className = 'state-badge' + (running ? ' running' : session?.status === 'error' ? ' error' : '');
    $('stateLabel').textContent = running ? 'Running' : session?.status === 'error' ? 'Error' : session?.status === 'interrupted' ? 'Interrupted' : 'Idle';
    $('counter').textContent = `${session?.turns || 0} / ${session?.maxTurns || Number($('maxTurns').value)} replies`;
    const entries = (session?.log || []).slice(-4).reverse();
    $('activityBody').replaceChildren();
    const waitingName = running ? session.slots?.[session.waitingOn]?.name : '';
    if (waitingName) {
      const wait = document.createElement('div'); wait.className = 'waiting';
      wait.textContent = `Waiting for ${waitingName} …`;
      $('activityBody').appendChild(wait);
    }
    if (!entries.length && !running) { $('activityBody').textContent = 'Waiting for a task.'; }
    for (const entry of entries) {
      const line = document.createElement('div');
      line.textContent = entry.text;
      $('activityBody').appendChild(line);
    }
    if (session?.status === 'error') notify(session.error || 'Something went wrong.');
  }
  async function status() { const result = await browser.runtime.sendMessage({ kind: 'PONG_GET' }); if (result.ok) render(result.session); }
  async function start() {
    notify();
    $('start').disabled = true;
    try {
      const list = chosen();
      if (list.length < 2) throw Error('Choose at least two AI chats. Open an existing conversation on each site first.');
      if (new Set(list.map(c => c.id)).size !== list.length) throw Error('Choose a different tab for each AI.');
      if (!(await checkAccess())) throw Error('Click “Grant access” first.');
      if ($('mission').value.trim().length < 5) throw Error('Write a task of at least 5 characters.');
      const data = await browser.runtime.sendMessage({
        kind: 'PONG_START', tabIds: list.map(c => c.id), mission: $('mission').value,
        startIndex: Number($('startIndex').value) || 0,
        maxTurns: Number($('maxTurns').value),
        replyChars: Number($('replyChars').value), memoryChars: 550
      });
      if (!data?.ok) throw Error(data?.error || 'Could not start.');
      render(data.session);
    } catch (e) { notify(e.message); await status(); }
  }
  async function stop() {
    try { await browser.runtime.sendMessage({ kind: 'PONG_STOP' }); await status(); }
    catch (e) { notify(e.message); }
  }
  $('start').addEventListener('click', start);
  $('stop').addEventListener('click', stop);
  $('grant').addEventListener('click', grant);
  $('maxTurns').addEventListener('change', () => status().catch(() => {}));
  $('refresh').addEventListener('click', () => refreshTabs().catch(e => notify(e.message)));
  for (let i = 0; i < SLOTS; i++) slotEl(i).addEventListener('change', updateStart);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.pongSession) render(changes.pongSession.newValue);
  });
  async function init() {
    const result = await browser.runtime.sendMessage({ kind: 'PONG_GET' });
    const s = result.session;
    if (s?.mission) $('mission').value = s.mission;
    if (s?.maxTurns) $('maxTurns').value = String(s.maxTurns);
    if (s?.replyChars) $('replyChars').value = String(s.replyChars);
    if (Array.isArray(s?.slots)) s.slots.forEach((x, i) => { if (i < SLOTS) selected[i] = String(x.id); });
    if (result.ok) render(s);
    await checkAccess();
    await showLicense();
    await refreshTabs();
    if (Number.isInteger(s?.first)) $('startIndex').value = String(s.first);
  }
  init().catch(e => notify('Could not connect to the add-on: ' + e.message));
})();
