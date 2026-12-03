import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createSandboxServer } from '../backend/payments/server.mjs';
import { sendcloud } from '../backend/shipping/sendcloud.mjs';

async function listen(server, t) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('shipping HTTP routes authenticate before consulting Sendcloud and stay off by default', async t => {
  const supabaseUrl = await listen(createServer((req, res) => {
    assert.equal(req.url, '/auth/v1/user');
    res.setHeader('content-type', 'application/json');
    const confirmed = req.headers.authorization === 'Bearer verified';
    res.end(JSON.stringify({ id: '00000000-0000-0000-0000-000000000001',
      email_confirmed_at: confirmed ? '2026-12-03T00:00:00Z' : null }));
  }), t);
  const settings = { supabaseUrl, publishableKey: 'fixture', serviceKey: 'fixture',
    stripeKey: 'sk_test_fixture', webhookSecret: 'whsec_fixture', returnOrigin: 'https://market.example' };
  const disabled = await listen(createSandboxServer(settings), t);
  assert.equal((await fetch(disabled + '/shipping/quotes', { method: 'POST' })).status, 404);

  let providerCalls = 0;
  let providerAvailable = true;
  const shippingProvider = sendcloud({
    apiKey: 'fixture', apiSecret: 'fixture',
    request: async url => {
      providerCalls++;
      if (!providerAvailable) return Response.json({ secretDetail: 'provider error' }, { status: 500 });
      if (url.pathname.endsWith('/service-points')) return Response.json({ data: { results: [] } });
      assert.equal(url.pathname, '/api/v3/shipping-options');
      return Response.json({ data: [{ code: 'home', quotes: [{ price: { total: { currency: 'EUR', value: '6.50' } } }] }] });
    },
  });
  const base = await listen(createSandboxServer({ ...settings, shippingProvider }), t);
  const quote = { fromPostalCode: '27050', toPostalCode: '00144', delivery: 'home',
    packages: [{ weightGrams: 500, lengthCm: 20, widthCm: 10, heightCm: 5 }] };
  const post = (path, body, token = 'verified', origin = 'https://market.example') => fetch(base + path, {
    method: 'POST', headers: { authorization: 'Bearer ' + token, origin, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const quotes = '/shipping/quotes';
  assert.equal((await post(quotes, { padding: 'x'.repeat(8192) })).status, 400);
  assert.equal((await post(quotes, quote, 'verified', 'https://wrong.example')).status, 403);
  assert.equal((await post(quotes, quote, 'unverified')).status, 401);
  assert.equal((await post(quotes, { ...quote, packages: [null] })).status, 400);
  assert.equal(providerCalls, 0);
  const response = await post(quotes, quote);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data[0].cents, 650);
  assert.deepEqual(await (await post('/shipping/pickup-points', { postal: '00144' })).json(), { data: [] });
  providerAvailable = false;
  const failure = await post(quotes, quote);
  assert.equal(failure.status, 503);
  assert.doesNotMatch(await failure.text(), /provider error/);
  for (let attempt = 0; attempt < 26; attempt++) assert.equal((await post(quotes, quote)).status, 503);
  assert.equal((await post(quotes, quote)).status, 429);
  assert.equal(providerCalls, 29);
});

test('checkout charges the shipping amount saved by the server, ignoring client amounts', async t => {
  const listingId = '00000000-0000-0000-0000-000000000075';
  const buyerId = '00000000-0000-0000-0000-000000000001';
  const quoteId = '00000000-0000-0000-0000-000000000077';
  const orderId = '00000000-0000-0000-0000-000000000078';
  let saved;
  let listingVisible = false;
  let reservedAt = new Date().toISOString();
  const checkoutKeys = [];
  const supabaseUrl = await listen(createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/auth/v1/user') {
      res.end(JSON.stringify({ id: buyerId, email_confirmed_at: '2026-12-03T00:00:00Z' }));
    } else if (path === '/rest/v1/listings') {
      assert.equal(req.headers.authorization, 'Bearer buyer-fixture');
      res.end(JSON.stringify(listingVisible ? [{ id: listingId, updated_at: '2026-12-03T00:00:00Z' }] : []));
    } else if (path === '/rest/v1/sandbox_listing_packages') {
      assert.equal(listingVisible, true);
      res.end(JSON.stringify([{ postal_code: '27050', weight_grams: 750, length_cm: 30,
        width_cm: 20, height_cm: 15, revision: quoteId }]));
    } else if (path === '/rest/v1/sandbox_shipping_quotes') {
      assert.equal(req.headers.authorization, 'Bearer service-fixture');
      [saved] = body;
      assert.equal(saved.shipping_cents, 650);
      assert.equal(saved.package_revision, quoteId);
      assert.equal(saved.buyer_id, buyerId);
      res.end(JSON.stringify([{ id: quoteId, service_code: saved.service_code, shipping_cents: saved.shipping_cents }]));
    } else if (path === '/rest/v1/rpc/reserve_shipped_sandbox_order') {
      assert.equal(req.headers.authorization, 'Bearer buyer-fixture');
      assert.deepEqual(body, { item_uuid: listingId, request_uuid: orderId, quote_uuid: quoteId, agreed_offer: null });
      res.end(JSON.stringify({ id: orderId, state: 'reserved', created_at: reservedAt, item_cents: 1000, shipping_cents: saved.shipping_cents, protection_cents: 120 }));
    } else {
      res.writeHead(404);
      res.end('{}');
    }
  }), t);
  const base = await listen(createSandboxServer({
    supabaseUrl, publishableKey: 'fixture', serviceKey: 'service-fixture', stripeKey: 'sk_test_fixture',
    webhookSecret: 'whsec_fixture', returnOrigin: 'https://market.example',
    shippingProvider: { rates: async payload => {
      assert.equal(payload.fromPostalCode, '27050');
      assert.deepEqual(payload.packages,[{ weightGrams: 750, lengthCm: 30, widthCm: 20, heightCm: 15 }]);
      return [{ id: 'home', name: 'Domicilio', cents: 650 }];
    } },
    stripeRequest: async (target, spec) => {
      assert.equal(spec.body.get('line_items[1][price_data][unit_amount]'), '650');
      checkoutKeys.push(spec.headers['Idempotency-Key']);
      return Response.json({ id: 'cs_test_mock', livemode: false, currency: 'eur', amount_total: 1770,
        url: 'https://checkout.stripe.com/c/pay/cs_test_mock' });
    },
  }), t);
  const post = (path, body) => fetch(base + path, { method: 'POST',
    headers: { authorization: 'Bearer buyer-fixture', 'content-type': 'application/json' },
    body: JSON.stringify(body) });
  const quoteInput = { listingId, delivery: 'home', fromPostalCode: '99999',
    toPostalCode: '00144', shippingCents: 1, packages: [{ weightGrams: 500, lengthCm: 20, widthCm: 10, heightCm: 5 }] };
  assert.equal((await post('/shipping/quotes', quoteInput)).status, 409);
  listingVisible = true;
  const quotation = await post('/shipping/quotes', quoteInput);
  assert.equal(quotation.status, 200);
  assert.equal((await quotation.json()).data[0].quoteId, quoteId);
  const checkoutInput = { listingId, requestId: orderId, fulfillment: 'shipping',
    shippingQuoteId: quoteId, shippingCents: 1 };
  const checkout = await post('/checkout', checkoutInput);
  assert.equal(checkout.status, 200);
  assert.equal((await checkout.json()).quote.totalCents, 1770);
  assert.equal((await post('/checkout', checkoutInput)).status, 200);
  assert.deepEqual(checkoutKeys, Array(2).fill('market-checkout-v1-' + orderId));
  reservedAt = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  assert.equal((await post('/checkout', checkoutInput)).status, 409);
  assert.equal(checkoutKeys.length, 2);
});

test('checkout readiness reflects the sandbox database flag without disclosing configuration', async t => {
  let available = true;
  let enabled = false;
  const supabaseUrl = await listen(createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    assert.match(req.url, /^\/rest\/v1\/commercial_settings\?/);
    if (!available) {
      res.writeHead(500);
      return res.end(JSON.stringify({ message: 'private upstream error' }));
    }
    res.end(JSON.stringify({ sandbox_orders_enabled: enabled }));
  }), t);
  const base = await listen(createSandboxServer({ supabaseUrl, publishableKey: 'fixture',
    serviceKey: 'fixture', stripeKey: 'sk_test_fixture', webhookSecret: 'whsec_fixture',
    returnOrigin: 'https://market.example' }), t);
  assert.deepEqual(await (await fetch(base + '/health')).json(), { status: 'ok' });
  assert.equal((await fetch(base + '/ready')).status, 503);
  enabled = true;
  assert.deepEqual(await (await fetch(base + '/ready')).json(), { status: 'ready' });
  available = false;
  const error = await fetch(base + '/ready');
  assert.equal(error.status, 503);
  assert.deepEqual(await error.json(), { status: 'unavailable' });
});

test('refund endpoint is opt-in and uses the order authorized by the admin RPC', async t => {
  const orderId = '00000000-0000-0000-0000-000000000075';
  const supabaseUrl = await listen(createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    const admin = req.headers.authorization === 'Bearer admin-fixture';
    if (req.url === '/rest/v1/rpc/is_market_admin') return res.end(JSON.stringify(admin));
    assert.equal(req.url, '/rest/v1/rpc/request_sandbox_dispute_refund');
    assert.ok(admin);
    res.end(JSON.stringify({ id:orderId, payment_intent_id:'pi_fixture', total_cents:650 }));
  }), t);
  let providerCalls = 0;
  const settings = { supabaseUrl, publishableKey:'fixture', serviceKey:'service-fixture', stripeKey:'sk_test_fixture',
    webhookSecret:'whsec_fixture', returnOrigin:'https://market.example',
    stripeRequest:async (url, options) => {
      providerCalls++;
      assert.equal(url, 'https://api.stripe.com/v1/refunds');
      assert.equal(options.body.get('amount'), '650');
      return Response.json({ object:'refund', id:'re_fixture', amount:650, currency:'eur',
        status:'pending', payment_intent:'pi_fixture' });
    },
  };
  const enabled = await listen(createSandboxServer({ ...settings, refundsEnabled:true }), t);
  const disabled = await listen(createSandboxServer(settings), t);
  const post = (base, token) => fetch(base+'/refund', {
    method:'POST', headers:{ authorization:'Bearer '+token, 'content-type':'application/json' },
    body:JSON.stringify({ orderId, amount: 1 }),
  });
  assert.equal((await post(disabled,'admin-fixture')).status,404);
  assert.equal((await post(enabled,'buyer-fixture')).status,403);
  assert.equal(providerCalls,0);
  const response = await post(enabled,'admin-fixture');
  assert.equal(response.status,202);
  assert.deepEqual(await response.json(),{ status:'pending' });
  assert.equal(providerCalls,1);
});
