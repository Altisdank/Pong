const { test } = require('node:test');
const assert = require('node:assert/strict');
const Lic = require('../extension/license.js');
const memory = () => { const d = {}; return { async get(k) { return { [k]: d[k] }; }, async set(o) { Object.assign(d, o); } }; };
const DAY = 86400000;

test('paywall is off by default: everything is free', async () => {
  assert.equal(Lic.CONFIG.enabled, false);
  assert.deepEqual(await Lic.status({ storage: memory() }), { allowed: true, mode: 'free' });
});
test('when enabled: 3-day trial, then blocked', async () => {
  const storage = memory(); const config = { enabled: true, trialDays: 3, checkoutUrl: 'https://example.com/buy' };
  const t0 = Date.UTC(2026, 0, 1);
  assert.equal((await Lic.status({ storage, now: t0, config })).daysLeft, 3);
  const day2 = await Lic.status({ storage, now: t0 + 2 * DAY, config });
  assert.equal(day2.allowed, true); assert.equal(day2.daysLeft, 1);
  const after = await Lic.status({ storage, now: t0 + 3 * DAY + 1, config });
  assert.equal(after.allowed, false); assert.equal(after.mode, 'expired');
});
