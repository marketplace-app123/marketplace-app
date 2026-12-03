import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { sendcloud, ShippingInputError } from '../shipping/sendcloud.mjs';
import { stripeSandbox, verifyStripeEvent } from './stripe-sandbox.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sessionOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

async function raw(request, limit = 1024 * 1024) {
  const buffers = [];
  let length = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) throw new Error('Richiesta troppo grande');
    buffers.push(chunk);
  }
  return Buffer.concat(buffers);
}

async function unwrap(query) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return data;
}

export function createSandboxServer({
  supabaseUrl, publishableKey, serviceKey, stripeKey, webhookSecret, returnOrigin, stripeRequest = fetch, shippingProvider, refundsEnabled = false, logWebhook,
}) {
  if (!supabaseUrl || !publishableKey || !serviceKey || !webhookSecret?.startsWith('whsec_')) {
    throw new Error('Configurazione sandbox incompleta');
  }
  const browserOrigin = new URL(returnOrigin).origin;
  const provider = stripeSandbox({ key: stripeKey, returnOrigin: browserOrigin, request: stripeRequest });
  let shippingWindow = 0;
  let shippingRequests = 0;
  const service = createClient(supabaseUrl, serviceKey, { auth: sessionOptions });

  async function record(event) {
    const object = event.data?.object;
    if (!object) throw new Error('Oggetto evento mancante');
    const completed = ['checkout.session.completed','checkout.session.async_payment_succeeded'].includes(event.type);
    const expiration = ['checkout.session.expired','checkout.session.async_payment_failed'].includes(event.type);
    if (completed && object.payment_status !== 'paid') return false;
    if (completed || expiration) {
      if (object.mode !== 'payment' || !uuid.test(object.metadata?.order_id ?? '') ||
          object.client_reference_id !== object.metadata.order_id || object.livemode !== false) {
        throw new Error('Sessione evento non valida');
      }
      await unwrap(service.rpc('record_sandbox_payment', {
        order_uuid: object.metadata.order_id,
        event_id: event.id,
        event_kind: expiration ? 'expired' : 'paid',
        intent_id: typeof object.payment_intent === 'string' ? object.payment_intent : null,
        paid_cents: object.amount_total, payment_currency: object.currency,
      }));
      return true;
    } else if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created') {
      const refund = event.type === 'charge.refunded';
      if (refund && object.refunded !== true) return false;
      if (typeof object.payment_intent !== 'string') throw new Error('Riferimento pagamento mancante');
      const order = await unwrap(service.from('sandbox_orders').select('id')
        .eq('payment_intent_id', object.payment_intent).maybeSingle());
      if (!order) throw new Error('Ordine di prova non ancora associato al pagamento');
      await unwrap(service.rpc('record_sandbox_payment', {
        order_uuid: order.id, event_id: event.id, event_kind: refund ? 'refunded' : 'disputed',
        intent_id: object.payment_intent, paid_cents: refund ? object.amount_refunded : null,
        payment_currency: refund ? object.currency : null,
      }));
      return true;
    }
    return false;
  }

  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const send = (status, data) => { res.writeHead(status); res.end(JSON.stringify(data)); };
    if (req.url === '/health' && req.method === 'GET') return send(200, { status: 'ok' });
    if (req.url === '/ready' && req.method === 'GET') {
      try {
        const { data, error } = await service.from('commercial_settings').select('sandbox_orders_enabled')
          .eq('singleton', true).abortSignal(AbortSignal.timeout(3000)).single();
        if (!error && data?.sandbox_orders_enabled === true) return send(200, { status: 'ready' });
      } catch {
        // Keep dependency details and credentials out of the public health response.
      }
      return send(503, { status: 'unavailable' });
    }
    if (req.url === '/webhook' && req.method === 'POST') {
      let event;
      try {
        event = verifyStripeEvent(await raw(req), req.headers['stripe-signature'], webhookSecret);
      } catch {
        return send(400, { error: 'Evento di prova non valido' });
      }
      let outcome;
      try {
        outcome = await record(event) ? 'recorded' : 'ignored';
      } catch {
        outcome = 'retry';
      }
      logWebhook?.({
        time: new Date().toISOString(),
        eventId: /^evt_[a-z0-9]{1,120}$/i.test(event.id ?? '') ? event.id : undefined,
        eventType: /^[a-z_.]{1,100}$/.test(event.type ?? '') ? event.type : undefined,
        outcome,
      });
      return outcome === 'retry'
        ? send(503, { error: 'Evento di prova non applicato' })
        : send(200, { received: true });
    }
    const shippingPath = req.url === '/shipping/quotes' || req.url === '/shipping/pickup-points';
    const refundPath = req.url === '/refund' && refundsEnabled;
    if (req.url !== '/checkout' && !refundPath && !(shippingPath && shippingProvider)) {
      return send(404, { error: 'Risorsa non disponibile' });
    }
    if (req.headers.origin && req.headers.origin !== browserOrigin) return send(403, { error: 'Origine non ammessa' });
    res.setHeader('Access-Control-Allow-Origin', browserOrigin);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    if (req.method !== 'POST') return send(405, { error: 'Metodo non disponibile' });
    if (!/^Bearer \S+$/.test(req.headers.authorization ?? '')) return send(401, { error: 'Accesso richiesto' });
    const authorization = req.headers.authorization;
    const client = createClient(supabaseUrl, publishableKey, {
      auth: sessionOptions, global: { headers: { Authorization: authorization } },
    });
    if (refundPath) {
      let payload;
      try {
        payload = JSON.parse((await raw(req, 2048)).toString('utf8'));
        if (typeof payload?.orderId !== 'string' || !uuid.test(payload.orderId)) throw new Error();
      } catch {
        return send(400, { error: 'Ordine di prova non valido' });
      }
      let order;
      try {
        if (await unwrap(client.rpc('is_market_admin')) !== true) return send(403, { error: 'Accesso amministrativo riservato' });
        order = await unwrap(client.rpc('request_sandbox_dispute_refund', { order_uuid: payload.orderId }));
      } catch {
        return send(409, { error: 'Rimborso sandbox non disponibile o da riconciliare' });
      }
      try {
        const accepted = await provider.refundOrder({
          id: order.id, paymentIntent: order.payment_intent_id, totalCents: order.total_cents,
        });
        return send(202, accepted);
      } catch {
        return send(503, { error: 'Verifica l’esito su Stripe o riprova dallo stesso ordine' });
      }
    }
    if (shippingPath) {
      let payload;
      try {
        payload = JSON.parse((await raw(req, 8192)).toString('utf8'));
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ShippingInputError();
      } catch {
        return send(400, { error: 'Dati della spedizione non validi' });
      }
      try {
        const { data, error } = await client.auth.getUser(authorization.slice(7));
        if (error || !data?.user?.email_confirmed_at) return send(401, { error: 'Accesso verificato richiesto' });
        const now = Date.now();
        if (now >= shippingWindow) {
          shippingWindow = now + 60000;
          shippingRequests = 0;
        }
        if (shippingRequests >= 30) {
          res.setHeader('Retry-After', String(Math.ceil((shippingWindow - now) / 1000)));
          return send(429, { error: 'Troppe richieste. Riprova tra poco.' });
        }
        shippingRequests++;
        if (req.url === '/shipping/pickup-points') {
          return send(200, { data: await shippingProvider.servicePoints(payload) });
        }
        let listing;
        if (payload.listingId != null) {
          if (!uuid.test(payload.listingId)) throw new ShippingInputError('Annuncio non valido');
          listing = await unwrap(client.from('listings').select('id,updated_at')
            .eq('id', payload.listingId).eq('status', 'active').in('kind', ['sale','lot'])
            .neq('seller_id', data.user.id).maybeSingle());
          if (!listing) return send(409, { error: 'Annuncio non disponibile' });
        }
        let parcel;
        if (listing) {
          parcel = await unwrap(service.from('sandbox_listing_packages')
            .select('postal_code,weight_grams,length_cm,width_cm,height_cm,revision')
            .eq('listing_id', listing.id).maybeSingle());
          if (!parcel) return send(409, { error: 'Il venditore non ha ancora impostato il pacco per questo annuncio' });
          payload.fromPostalCode = parcel.postal_code;
          payload.packages = [{ weightGrams: parcel.weight_grams, lengthCm: parcel.length_cm,
            widthCm: parcel.width_cm, heightCm: parcel.height_cm }];
        }
        const rates = await shippingProvider.rates(payload);
        if (!listing || !rates.length) return send(200, { data: rates });
        const rows = rates.slice(0, 10).map(rate => ({
          buyer_id: data.user.id, listing_id: listing.id, listing_updated_at: listing.updated_at,
          package_revision: parcel.revision,
          shipping_cents: rate.cents, service_code: rate.id, delivery: payload.delivery,
          origin_postal_code: payload.fromPostalCode, destination_postal_code: payload.toPostalCode,
          packages: payload.packages.map(({ weightGrams, lengthCm, widthCm, heightCm }) =>
            ({ weightGrams, lengthCm, widthCm, heightCm })),
          service_point_id: payload.delivery === 'pickup' ? String(payload.servicePointId) : null,
          service_point_name: payload.delivery === 'pickup' ? rate.pickupPointName ?? null : null,
        }));
        const saved = await unwrap(service.from('sandbox_shipping_quotes').insert(rows).select('id,service_code,shipping_cents'));
        return send(200, { data: saved.map(quote => {
          const rate = rates.find(item => item.id === quote.service_code && item.cents === quote.shipping_cents);
          return { ...rate, quoteId: quote.id };
        }) });
      } catch (error) {
        if (error instanceof ShippingInputError) return send(400, { error: error.message });
        return send(503, { error: 'Preventivi di spedizione temporaneamente non disponibili' });
      }
    }
    let payload;
    try {
      payload = JSON.parse((await raw(req)).toString('utf8'));
      if (!uuid.test(payload?.listingId ?? '') || !uuid.test(payload?.requestId ?? '') ||
          !['in_person','tucano_fiere','shipping'].includes(payload.fulfillment) ||
          (payload.fulfillment === 'shipping' && (!shippingProvider || !uuid.test(payload.shippingQuoteId ?? ''))) ||
          (payload.fulfillment !== 'shipping' && payload.shippingQuoteId != null) ||
          (payload.offerId != null && !uuid.test(payload.offerId)) ||
          (payload.fulfillment === 'tucano_fiere' && (typeof payload.pickupFairId !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(payload.pickupDay ?? '')))) throw new Error('request');
    } catch {
      return send(400, { error: 'Richiesta di prova non valida' });
    }
    const { data: identity, error: authError } = await client.auth.getUser(authorization.slice(7));
    if (authError || (payload.fulfillment === 'shipping' && !identity?.user?.email_confirmed_at)) return send(401, { error: 'Accesso richiesto' });
    let order;
    try {
      order = payload.fulfillment === 'shipping'
        ? await unwrap(client.rpc('reserve_shipped_sandbox_order', {
          item_uuid: payload.listingId, request_uuid: payload.requestId,
          quote_uuid: payload.shippingQuoteId, agreed_offer: payload.offerId ?? null,
        }))
        : await unwrap(client.rpc('reserve_sandbox_order', {
        item_uuid: payload.listingId, request_uuid: payload.requestId,
        delivery: payload.fulfillment, agreed_offer: payload.offerId ?? null,
        pickup_fair: payload.pickupFairId ?? null, collection_day: payload.pickupDay ?? null,
      }));
    } catch {
      return send(409, { error: payload.fulfillment === 'shipping'
        ? 'Articolo o preventivo non disponibile. Richiedi una nuova stima.'
        : 'Articolo non disponibile per l’acquisto di prova' });
    }
    if (order.state !== 'reserved') return send(409, { error: 'Ordine di prova già elaborato' });
    // Stripe may remove idempotency keys after 24 hours.
    if (!(Date.now() - Date.parse(order.created_at) < 23 * 60 * 60 * 1000)) {
      return send(409, { error: 'Prenotazione da verificare prima di riaprire il pagamento' });
    }
    try {
      const session = await provider.createCheckout({
        id: order.id, itemCents: order.item_cents, shippingCents: order.shipping_cents,
        protectionCents: order.protection_cents,
      });
      return send(200, { ...session, orderId: order.id });
    } catch {
      return send(503, { error: 'Checkout di prova non disponibile. Riprova con lo stesso riferimento.' });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createSandboxServer({
    supabaseUrl: process.env.MARKET_SUPABASE_URL,
    publishableKey: process.env.MARKET_SUPABASE_PUBLISHABLE_KEY,
    serviceKey: process.env.MARKET_SUPABASE_SERVICE_KEY,
    stripeKey: process.env.MARKET_STRIPE_TEST_KEY,
    webhookSecret: process.env.MARKET_STRIPE_WEBHOOK_SECRET,
    returnOrigin: process.env.MARKET_CHECKOUT_RETURN_ORIGIN,
    logWebhook: entry => console.log(JSON.stringify({ component: 'stripe-sandbox-webhook', ...entry })),
    refundsEnabled: process.env.MARKET_SANDBOX_REFUNDS_ENABLED === 'true',
    shippingProvider: process.env.MARKET_SHIPPING_QUOTES_ENABLED === 'true'
      ? sendcloud({ apiKey: process.env.MARKET_SENDCLOUD_API_KEY, apiSecret: process.env.MARKET_SENDCLOUD_API_SECRET })
      : undefined,
  });
  const port = Number(process.env.MARKET_CHECKOUT_PORT || 3100);
  const host = process.env.MARKET_CHECKOUT_HOST || '127.0.0.1';
  server.listen(port, host, () => console.log('Checkout di prova in ascolto sulla porta ' + port));
}
