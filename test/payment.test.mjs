import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { checkoutQuote, stripeSandbox, verifyStripeEvent } from '../backend/payments/stripe-sandbox.mjs';

test('sandbox checkout sends authoritative amounts and a deterministic idempotency key', async () => {
  const order = { id: '00000000-0000-0000-0000-000000000001', itemCents: 1000, shippingCents: 250 };
  const expected = { itemCents: 1000, shippingCents: 250, protectionCents: 120, totalCents: 1370 };
  assert.deepEqual(checkoutQuote(order), expected);
  const argumentsList = [];
  const client = stripeSandbox({
    key: 'sk_test_sample',
    returnOrigin: 'https://development.example',
    request: async (url, options) => {
      argumentsList.push(options.headers['Idempotency-Key']);
      assert.equal(url, 'https://api.stripe.com/v1/checkout/sessions');
      assert.equal(options.body.get('line_items[2][price_data][unit_amount]'), '120');
      assert.equal(options.body.get('payment_intent_data[transfer_group]'), 'market_order_' + order.id);
      return Response.json({ id: 'cs_test_mock', livemode: false, currency: 'eur', amount_total: 1370,
        url: 'https://checkout.stripe.com/c/pay/cs_test_mock' });
    },
  });
  assert.deepEqual((await client.createCheckout(order)).quote, expected);
  await client.createCheckout(order);
  assert.equal(argumentsList[0], argumentsList[1]);
  assert.throws(() => stripeSandbox({ key: 'sk_live_sample', returnOrigin: 'https://development.example' }), /di test/);
});

test('webhook validation rejects tampered, stale and live-mode events', () => {
  const secret = 'whsec_local_fixture';
  const time = 1760000000;
  function sign(body) {
    return 't=' + time + ',v1=' + createHmac('sha256', secret).update(time + '.').update(body).digest('hex');
  }
  const valid = Buffer.from('{"id":"evt_fixture","livemode":false}');
  const live = Buffer.from('{"id":"evt_fixture","livemode":true}');
  assert.equal(verifyStripeEvent(valid, sign(valid), secret, time * 1000).id, 'evt_fixture');
  assert.throws(() => verifyStripeEvent(live, sign(valid), secret, time * 1000), /Firma/);
  assert.throws(() => verifyStripeEvent(live, sign(live), secret, time * 1000), /sandbox/);
  assert.throws(() => verifyStripeEvent(valid, sign(valid), secret, (time + 301) * 1000), /Timestamp/);
});

test('sandbox full refunds use the saved amount and a stable Stripe idempotency key', async () => {
  const values = { id: '00000000-0000-0000-0000-000000000022', paymentIntent: 'pi_fixture', totalCents: 1120 };
  const keys = [];
  let currency = 'eur';
  const client = stripeSandbox({
    key: 'sk_test_sample',
    returnOrigin: 'https://development.example',
    request: async (target, options) => {
      assert.equal(target, 'https://api.stripe.com/v1/refunds');
      assert.equal(options.body.get('payment_intent'), values.paymentIntent);
      assert.equal(options.body.get('amount'), '1120');
      keys.push(options.headers['Idempotency-Key']);
      return Response.json({ object:'refund', id:'re_fixture', amount:1120, currency,
        status:'pending', payment_intent:values.paymentIntent });
    },
  });
  assert.deepEqual(await client.refundOrder(values), { status:'pending' });
  assert.deepEqual(await client.refundOrder(values), { status:'pending' });
  assert.equal(keys[0],keys[1]);
  currency = 'usd';
  await assert.rejects(client.refundOrder(values), /non valida/);
});
