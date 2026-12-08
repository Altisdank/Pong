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
  let selected = { chatgpt: '', claude: '' };
  const provider = url => globalThis.PongLogic.providerForUrl(url);
  const HOSTS = ['https://chatgpt.com/*', 'https://chat.openai.com/*', 'https://claude.ai/*'];
  const NAME = { chatgpt: 'ChatGPT', claude: 'Claude' };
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
      if (ok) notify('Access granted. Reload the two chat tabs once.');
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
    selected = { chatgpt: $('chatgpt').value || selected.chatgpt, claude: $('claude').value || selected.claude };
    const tabs = await browser.tabs.query({});
    const matches = { chatgpt: [], claude: [] };
    for (const tab of tabs) {
      const p = provider(tab.url);
      if (p) matches[p].push(tab);
    }
    for (const p of ['chatgpt', 'claude']) {
      const select = $(p);
      select.replaceChildren();
      if (!matches[p].length) {
        const option = document.createElement('option'); option.value = '';
        option.textContent = `No open ${p === 'claude' ? 'Claude' : 'ChatGPT'} chat`;
        select.appendChild(option);
      }
      for (const tab of matches[p]) {
        const option = document.createElement('option'); option.value = String(tab.id);
        option.textContent = (tab.title || 'Untitled chat').slice(0, 52);
        select.appendChild(option);
      }
      if (selected[p] && matches[p].some(t => String(t.id) === selected[p])) select.value = selected[p];
    }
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
    if (running && session.waitingOn) {
      const wait = document.createElement('div'); wait.className = 'waiting';
      wait.textContent = `Waiting for ${NAME[session.waitingOn]} …`;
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
      const chatgptTabId = Number($('chatgpt').value);
      const claudeTabId = Number($('claude').value);
      if (!chatgptTabId || !claudeTabId) throw Error('Open an existing chat on both sites first (an address with /c/… and /chat/…).');
      if (!(await checkAccess())) throw Error('Click “Grant access” first.');
      if ($('mission').value.trim().length < 5) throw Error('Write a task of at least 5 characters.');
      const data = await browser.runtime.sendMessage({
        kind: 'PONG_START', chatgptTabId, claudeTabId, mission: $('mission').value,
        startProvider: $('startProvider').value,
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
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.pongSession) render(changes.pongSession.newValue);
  });
  async function init() {
    const result = await browser.runtime.sendMessage({ kind: 'PONG_GET' });
    const s = result.session;
    if (s?.mission) $('mission').value = s.mission;
    if (s?.maxTurns) $('maxTurns').value = String(s.maxTurns);
    if (s?.replyChars) $('replyChars').value = String(s.replyChars);
    if (s?.first) $('startProvider').value = s.first;
    if (s?.tabs) selected = { chatgpt: String(s.tabs.chatgpt), claude: String(s.tabs.claude) };
    if (result.ok) render(s);
    await checkAccess();
    await showLicense();
    await refreshTabs();
  }
  init().catch(e => notify('Could not connect to the add-on: ' + e.message));
})();
