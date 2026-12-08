/* PONG paywall hook. DISABLED by default: everything is free until `enabled` is set to true.
 *
 * To turn on a trial + paywall later:
 *   1. Set CONFIG.enabled = true and CONFIG.checkoutUrl to your payment page.
 *   2. Implement verifyLicense() against your payment provider (e.g. a license-key API
 *      from Lemon Squeezy, Gumroad or ExtensionPay). Add that host to host_permissions.
 *   3. Run `npm test` — tests/license.test.js covers the trial logic.
 * Note: a purely local trial can be bypassed by a technical user. Real enforcement needs
 * the provider's server-side license check.
 */
(function (root) {
  'use strict';
  const CONFIG = {
    enabled: false,
    trialDays: 3,
    checkoutUrl: ''
  };
  const KEY = 'pongLicense';
  const DAY = 24 * 60 * 60 * 1000;

  async function verifyLicense(/* key */) {
    // Placeholder: return true when the payment provider confirms the key.
    return false;
  }
  async function load(storage) {
    const r = await storage.get(KEY);
    return r[KEY] || {};
  }
  async function status({ storage = root.browser?.storage?.local, now = Date.now(), config = CONFIG } = {}) {
    if (!config.enabled || !storage) return { allowed: true, mode: 'free' };
    const data = await load(storage);
    if (!data.firstUse) { data.firstUse = now; await storage.set({ [KEY]: data }); }
    if (data.licenseKey && data.licenseValid) return { allowed: true, mode: 'paid' };
    const left = data.firstUse + config.trialDays * DAY - now;
    if (left > 0) return { allowed: true, mode: 'trial', daysLeft: Math.ceil(left / DAY) };
    return { allowed: false, mode: 'expired', checkoutUrl: config.checkoutUrl };
  }
  async function activate(key, { storage = root.browser?.storage?.local } = {}) {
    const valid = await verifyLicense(String(key || '').trim());
    const data = await load(storage);
    await storage.set({ [KEY]: { ...data, licenseKey: valid ? String(key).trim() : '', licenseValid: valid } });
    return valid;
  }
  root.PongLicense = { CONFIG, status, activate };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PongLicense;
})(typeof globalThis !== 'undefined' ? globalThis : this);
