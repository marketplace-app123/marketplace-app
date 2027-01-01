import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createSandboxServer } from '../backend/payments/server.mjs';
import { isStripeTestKey } from '../backend/payments/stripe-sandbox.mjs';

export async function verifyStripePayment({ stripeKey, supabaseUrl, publishableKey, serviceKey, buyer, listingId }) {
  assert.ok(isStripeTestKey(stripeKey), 'È richiesta una chiave Stripe di test');
  const { chromium } = await import(process.env.MARKET_PLAYWRIGHT_MODULE);
  const target = 'http://127.0.0.1:3101';
  const manual = process.env.MARKET_STRIPE_MANUAL === 'true';
  const returnOrigin = manual ? 'https://example.com' : 'http://localhost:3100';
  const listener = spawn('stripe', ['listen', '--events', 'checkout.session.completed',
    '--forward-to', target + '/webhook'], {
    env: { ...process.env, STRIPE_API_KEY: stripeKey },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let server;
  let browser;
  try {
    let output = '';
    let signingSecret;
    function inspect(chunk) {
      output = (output + chunk).slice(-2000);
      signingSecret ||= output.match(/whsec_[a-zA-Z0-9]+/)?.[0];
    }
    listener.stdout.on('data', inspect);
    listener.stderr.on('data', inspect);
    let listenerError;
    listener.once('error', error => { listenerError = error; });
    for (let attempt = 0; attempt < 30 && !signingSecret && !listenerError && listener.exitCode === null; attempt++) {
      await delay(1000);
    }
    assert.ok(signingSecret, 'Il listener Stripe per i webhook sandbox non è disponibile');
    server = createSandboxServer({ supabaseUrl, publishableKey, serviceKey, stripeKey,
      webhookSecret: signingSecret, returnOrigin });
    server.listen(3101, '127.0.0.1');
    await once(server, 'listening');
    const { data: { session } } = await buyer.auth.getSession();
    const response = await fetch(target + '/checkout', { method: 'POST',
      headers: { authorization: 'Bearer ' + session.access_token, 'content-type': 'application/json' },
      body: JSON.stringify({ listingId, requestId: randomUUID(), fulfillment: 'in_person' }),
    });
    assert.equal(response.status, 200);
    const checkout = await response.json();
    assert.ok(checkout.id.startsWith('cs_test_') && new URL(checkout.url).origin === 'https://checkout.stripe.com');
    const expectedTotal = manual ? 175 : 1120;
    assert.equal(checkout.quote.totalCents, expectedTotal);
    if (manual) {
      console.log('Stripe manual sandbox order: ' + checkout.orderId);
    } else {
      let stage = 'apertura della pagina';
      browser = await chromium.launch();
      const page = await browser.newPage({ locale: 'en-US' });
      await page.route(returnOrigin + '/?payment=return', route => route.fulfill({ body: 'Ritorno Stripe sandbox' }));
      try {
        const loaded = await page.goto(checkout.url, { waitUntil: 'domcontentloaded' });
        assert.ok(loaded?.ok(), 'La pagina Checkout non è disponibile');
        stage = 'compilazione carta di test';
        const card = page.locator('#cardNumber, input[autocomplete="cc-number"]').first();
        const cardChoice = page.getByRole('radio', { name: /^card$/i })
          .or(page.getByRole('button', { name: /^card$/i }))
          .or(page.getByTestId('card-accordion-item-button')).first();
        await card.or(cardChoice).first().waitFor({ state: 'visible', timeout: 20000 });
        if (!(await card.isVisible())) await cardChoice.click();
        await card.fill('4242424242424242', { timeout: 12000 });
        await page.locator('#cardExpiry').fill('12' + String(new Date().getFullYear() + 2).slice(-2));
        await page.locator('#cardCvc').fill('123');
        const email = page.locator('#email');
        if (await email.isVisible()) await email.fill('test-buyer@example.com');
        const name = page.locator('#billingName');
        if (await name.isVisible()) await name.fill('Test Marketplace');
        const postal = page.locator('#billingPostalCode');
        if (await postal.isVisible()) await postal.fill('10001');
        stage = 'invio del pagamento di prova';
        await page.getByRole('button', { name: /^(pay|paga)( |$)/i }).click({ timeout: 12000 });
        stage = 'ritorno dopo il pagamento';
        await page.waitForURL(returnOrigin + '/?payment=return', { timeout: 30000 });
      } catch {
        const status = await page.evaluate(() => ({
          fields: ['cardNumber','cardExpiry','cardCvc','email'].filter(id => document.getElementById(id)),
          cardOption: Boolean(document.querySelector('[data-testid="card-accordion-item-button"]')),
          blocked: /verify you are human|captcha|unusual traffic/i.test(document.body?.innerText ?? ''),
          unavailable: /could not load|something went wrong|unable to load/i.test(document.body?.innerText ?? ''),
        })).catch(() => null);
        console.error('Stripe Checkout sandbox diagnostics: ' + JSON.stringify(status));
        throw new Error('Stripe Checkout sandbox: errore durante ' + stage);
      }
    }

    for (let attempt = 0; attempt < (manual ? 600 : 45); attempt++) {
      const { data, error } = await buyer.from('sandbox_orders').select('state,total_cents,payment_intent_id')
        .eq('id', checkout.orderId).single();
      assert.ok(!error, 'Lettura dell’ordine di prova non riuscita');
      if (data.state === 'paid') {
        assert.equal(data.total_cents, expectedTotal);
        assert.ok(data.payment_intent_id?.startsWith('pi_'));
        console.log('Stripe sandbox: carta di test accettata, webhook Stripe ricevuto, ordine pagato per ' + expectedTotal + ' centesimi.');
        return;
      }
      await delay(1000);
    }
    throw new Error('L’ordine di prova non risulta pagato dopo il webhook Stripe');
  } finally {
    listener.kill();
    await browser?.close();
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  }
}
