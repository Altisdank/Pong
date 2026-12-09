/* PONG browser compatibility: gives Chrome the small part of Firefox's `browser.*` API that PONG uses.
 * In Firefox `browser` already exists and this file does nothing.
 * Page scripts only get a few APIs (no tabs, no windows), so every part is built only when it exists.
 * The one real difference: Firefox lets a message listener return a Promise (and a thrown error rejects
 * the sender's promise); Chrome needs sendResponse. The wrapper below maps one onto the other. */
(function (root) {
  'use strict';
  if (typeof root.browser !== 'undefined' || typeof root.chrome === 'undefined' || !root.chrome.runtime) return;
  const c = root.chrome;
  const ERR = '__pongError';
  const unwrap = (r) => { if (r && typeof r === 'object' && ERR in r) throw new Error(r[ERR]); return r; };
  const onMessage = {
    addListener(fn) {
      c.runtime.onMessage.addListener((msg, sender, sendResponse) => {
        let result;
        try { result = fn(msg, sender); } catch (e) { sendResponse({ [ERR]: String(e?.message || e) }); return false; }
        if (result && typeof result.then === 'function') {
          result.then((v) => sendResponse(v), (e) => sendResponse({ [ERR]: String(e?.message || e) }));
          return true; // keep the channel open for the async answer
        }
        if (result !== undefined) { sendResponse(result); }
        return false;
      });
    },
  };
  const api = {
    runtime: {
      // A getter: after the add-on is reloaded, an old page script sees `undefined` here and knows it is orphaned.
      get id() { try { return c.runtime && c.runtime.id; } catch { return undefined; } },
      onMessage,
      sendMessage: (...a) => c.runtime.sendMessage(...a).then(unwrap),
      onStartup: c.runtime.onStartup,
      onInstalled: c.runtime.onInstalled,
    },
    storage: c.storage,
  };
  if (c.tabs) {
    api.tabs = {
      get: (...a) => c.tabs.get(...a),
      query: (...a) => c.tabs.query(...a),
      update: (...a) => c.tabs.update(...a),
      sendMessage: (...a) => c.tabs.sendMessage(...a).then(unwrap),
      onRemoved: c.tabs.onRemoved,
      onUpdated: c.tabs.onUpdated,
    };
  }
  if (c.windows) api.windows = { update: (...a) => c.windows.update(...a) };
  if (c.action) {
    api.action = {
      setBadgeText: (...a) => c.action.setBadgeText(...a),
      setBadgeBackgroundColor: (...a) => c.action.setBadgeBackgroundColor(...a),
    };
  }
  if (c.permissions) api.permissions = c.permissions;
  if (c.scripting) api.scripting = c.scripting;
  root.browser = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
