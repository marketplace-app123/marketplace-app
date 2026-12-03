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
