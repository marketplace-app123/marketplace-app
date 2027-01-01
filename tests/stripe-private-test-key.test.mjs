import assert from 'node:assert/strict';
import test from 'node:test';
import { isStripeTestKey, stripeSandbox } from '../backend/payments/stripe-sandbox.mjs';

test('Stripe sandbox accepts standard and restricted test keys', () => {
  for (const key of ['sk_test_fixture123', 'rk_test_fixture123']) {
    assert.equal(isStripeTestKey(key), true);
    assert.equal(typeof stripeSandbox({ key, returnOrigin: 'http://localhost:3100',
      request: () => { throw new Error('No network during test'); } }).createCheckout, 'function');
  }
});

test('Stripe sandbox rejects live, publishable, malformed and empty credentials', () => {
  for (const key of ['sk_live_fixture', 'rk_live_fixture', 'pk_test_fixture',
    'sk_test_', 'rk_test_bad key', 'rk_test_fixture\n', '', undefined, null, 123]) {
    assert.equal(isStripeTestKey(key), false);
    assert.throws(() => stripeSandbox({ key, returnOrigin: 'http://localhost:3100' }),
      /chiave Stripe di test/);
  }
});
