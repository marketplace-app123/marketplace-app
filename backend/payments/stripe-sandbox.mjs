import { createHmac, timingSafeEqual } from 'node:crypto';
import { protectionFee } from '../../src/market-rules.mjs';

export function checkoutQuote({ itemCents, shippingCents, fee, protectionCents: storedProtection }) {
  if (!Number.isSafeInteger(itemCents) || itemCents < 1 || itemCents > 100_000_000 ||
      !Number.isSafeInteger(shippingCents) || shippingCents < 0 || shippingCents > 100_000_000) {
    throw new RangeError('Importi dell’ordine non validi');
  }
  const protectionCents = storedProtection ?? protectionFee(itemCents, fee);
  if (!Number.isSafeInteger(protectionCents) || protectionCents < 0 || protectionCents > 200_000_000) {
    throw new RangeError('Importo protezione acquisti non valido');
  }
  return { itemCents, shippingCents, protectionCents, totalCents: itemCents + shippingCents + protectionCents };
}

export function verifyStripeEvent(rawBody, signature, signingSecret, now = Date.now()) {
  if (!Buffer.isBuffer(rawBody) || rawBody.length > 1024 * 1024 ||
      typeof signingSecret !== 'string' || !signingSecret.startsWith('whsec_') ||
      typeof signature !== 'string' || signature.length > 4096) {
    throw new Error('Webhook non valido');
  }
  const parts = signature.split(',');
  const timestamps = parts.filter(part => part.startsWith('t='));
  const timestamp = timestamps[0]?.slice(2);
  if (timestamps.length !== 1 || !/^\d{1,12}$/.test(timestamp ?? '') ||
      Math.abs(Math.floor(now / 1000) - Number(timestamp)) > 300) {
    throw new Error('Timestamp webhook non valido');
  }
  const expected = createHmac('sha256', signingSecret).update(timestamp + '.').update(rawBody).digest();
  const valid = parts.filter(part => /^v1=[a-f0-9]{64}$/i.test(part))
    .some(part => timingSafeEqual(expected, Buffer.from(part.slice(3), 'hex')));
  if (!valid) throw new Error('Firma webhook non valida');
  const event = JSON.parse(rawBody.toString('utf8'));
  if (!/^evt_[a-z0-9]+$/i.test(event?.id || '') || event.livemode !== false) {
    throw new Error('Evento non appartenente alla sandbox');
  }
  return event;
}

// Both standard and restricted Stripe sandbox keys are valid. Never accept live or publishable keys.
export function isStripeTestKey(key) {
  return typeof key === 'string' && key.trim() === key &&
    /^(?:sk|rk)_test_[A-Za-z0-9]+$/.test(key);
}

export function stripeSandbox({ key, returnOrigin, request = fetch }) {
  if (!isStripeTestKey(key)) throw new Error('È necessaria una chiave Stripe di test');
  const origin = new URL(returnOrigin);
  if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && origin.hostname === 'localhost')) {
    throw new Error('Origine di ritorno non valida');
  }

  return {
    async refundOrder({ id, paymentIntent, totalCents }) {
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id ?? '') ||
          !/^pi_[a-z0-9]+$/i.test(paymentIntent ?? '') || !Number.isSafeInteger(totalCents) || totalCents < 1) {
        throw new Error('Dati del rimborso non validi');
      }
      const response = await request('https://api.stripe.com/v1/refunds', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + key,
          'Idempotency-Key': 'market-sandbox-refund-v1-' + id,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ payment_intent: paymentIntent, amount: String(totalCents), 'metadata[order_id]': id }),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Stripe sandbox HTTP ' + response.status);
      const refund = await response.json();
      if (refund.object !== 'refund' || !/^re_[a-z0-9]+$/i.test(refund.id ?? '') ||
          refund.amount !== totalCents || refund.currency !== 'eur' ||
          refund.payment_intent !== paymentIntent || !['succeeded','pending'].includes(refund.status)) {
        throw new Error('Risposta di rimborso sandbox non valida');
      }
      return { status: refund.status };
    },

    async createCheckout(order) {
      if (!/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(order.id)) {
        throw new Error('Identificativo ordine non valido');
      }
      const quote = checkoutQuote(order);
      const data = new URLSearchParams({
        mode: 'payment',
        success_url: new URL('/?payment=return', origin).href,
        cancel_url: new URL('/?payment=cancel', origin).href,
        client_reference_id: order.id,
        'metadata[order_id]': order.id,
        'payment_intent_data[metadata][order_id]': order.id,
        'payment_intent_data[transfer_group]': 'market_order_' + order.id,
      });
      const lines = [
        ['Articolo', quote.itemCents], ['Spedizione', quote.shippingCents],
        ['Protezione acquisti', quote.protectionCents],
      ].filter(([, amount]) => amount > 0);
      lines.forEach(([name, amount], index) => {
        const path = 'line_items[' + index + ']';
        data.set(path + '[quantity]', '1');
        data.set(path + '[price_data][currency]', 'eur');
        data.set(path + '[price_data][unit_amount]', String(amount));
        data.set(path + '[price_data][product_data][name]', name);
      });
      const response = await request('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + key,
          'Idempotency-Key': 'market-checkout-v1-' + order.id,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: data,
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Stripe sandbox HTTP ' + response.status);
      const session = await response.json();
      const checkoutUrl = new URL(session.url);
      if (session.livemode !== false || !/^cs_test_[a-z0-9_]+$/i.test(session.id) ||
          session.amount_total !== quote.totalCents || session.currency !== 'eur' ||
          checkoutUrl.origin !== 'https://checkout.stripe.com') {
        throw new Error('Risposta di checkout di test non valida');
      }
      return { id: session.id, url: checkoutUrl.href, quote };
    },
  };
}
