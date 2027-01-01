import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { createHmac, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { sendcloud } from '../backend/shipping/sendcloud.mjs';
import { createSandboxServer } from '../backend/payments/server.mjs';
import { isStripeTestKey } from '../backend/payments/stripe-sandbox.mjs';
import { createClient } from '@supabase/supabase-js';

const env = parseEnv(execFileSync(process.env.MARKET_SUPABASE_CLI || 'supabase', ['status','-o','env'], {
  cwd: process.env.MARKET_LOCAL_PROJECT_DIR,
  encoding: 'utf8',
  stdio: ['ignore','pipe','ignore'],
}));
const url = new URL(env.API_URL);
if (!['127.0.0.1','localhost'].includes(url.hostname)) throw new Error('Collaudo consentito solo sullo stack locale.');
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const client = () => createClient(url.href, env.ANON_KEY || env.PUBLISHABLE_KEY, { auth });
const operator = createClient(url.href, env.SERVICE_ROLE_KEY || env.SECRET_KEY, { auth });

async function data(request) {
  const { data: value, error } = await request;
  if (error) throw new Error(error.message);
  return value;
}

async function provision(label) {
  const email = label + '-' + randomUUID() + '@example.test';
  const password = randomUUID() + 'Aa1!';
  await data(operator.auth.admin.createUser({ email, password, email_confirm: true }));
  const db = client();
  const { user } = await data(db.auth.signInWithPassword({ email, password }));
  await data(db.from('profiles').insert({ id: user.id, display_name: label }));
  return { db, id: user.id };
}

const authAddress = 'conferma-' + randomUUID() + '@example.test';
const initialPassword = randomUUID() + 'Aa1!';
const updatedPassword = randomUUID() + 'Aa1!';
const confirmation = await data(operator.auth.admin.generateLink({ type:'signup',email:authAddress,password:initialPassword }));
const self = client();
assert.ok((await self.auth.signInWithPassword({ email:authAddress,password:initialPassword })).error);
await data(self.auth.verifyOtp({ type:'email',token_hash:confirmation.properties.hashed_token }));
await data(self.auth.signOut());
const recovery = await data(operator.auth.admin.generateLink({ type:'recovery',email:authAddress }));
await data(self.auth.verifyOtp({ type:'recovery',token_hash:recovery.properties.hashed_token }));
await data(self.auth.updateUser({ password:updatedPassword }));
await data(self.auth.signOut());
await data(self.auth.signInWithPassword({ email:authAddress,password:updatedPassword }));
console.log('Supabase locale: conferma email e recupero password verificati con Auth.');

const seller = await provision('Venditore');
const buyer = await provision('Acquirente');
const third = await provision('Terzo');
const anonymous = client();
const listing = await data(seller.db.from('listings').insert({
  seller_id: seller.id, title: 'Vaso di collaudo', description: 'Un annuncio di prova',
  city: 'Codevilla', category: 'Casa', price_cents: 1500,
}).select().single());
const path = listing.id + '/1';
const storage = db => db.storage.from('listing-photos');
const bytes = await readFile(new URL('../assets/market-brand.png',import.meta.url));
await data(storage(seller.db).upload(path, bytes, { contentType: 'image/png' }));
assert.deepEqual(await data(anonymous.from('listings').select('id').eq('id',listing.id)), []);
assert.ok((await storage(anonymous).createSignedUrl(path,60)).error);

const saturday = new Date();
saturday.setUTCDate(saturday.getUTCDate() + 7 + (6 - saturday.getUTCDay()));
const pickupDay = saturday.toISOString().slice(0, 10);
await data(operator.rpc('refresh_tucano_calendar', { calendar: [
  { id: 'fiere-ci', name: 'Fiera CI', days: [pickupDay], hours: '09:00–18:30' },
] }));
await data(seller.db.rpc('set_listing_fair_days', {
  listing_uuid: listing.id, selections: [{ fair_id: 'fiere-ci', day: pickupDay }], enable_pickup: true,
}));
assert.deepEqual(await data(anonymous.from('listing_fair_days').select('day').eq('listing_id',listing.id)), []);
await data(operator.from('listings').update({ status:'active' }).eq('id',listing.id));
const visiblePickup = await data(anonymous.from('listing_fair_days')
  .select('day,pickup,tucano_fair_days!inner(name)').eq('listing_id',listing.id).single());
assert.deepEqual(visiblePickup,{ day:pickupDay,pickup:true,tucano_fair_days:{name:'Fiera CI'} });
assert.equal((await data(anonymous.from('listings').select('id').eq('id',listing.id).single())).id, listing.id);
assert.equal((await data(storage(anonymous).list(listing.id))).length,1);
const { signedUrl } = await data(storage(anonymous).createSignedUrl(path,60));
assert.deepEqual(Buffer.from(await (await fetch(signedUrl)).arrayBuffer()), bytes);
await data(buyer.db.from('favorites').insert({ user_id:buyer.id,listing_id:listing.id }));
assert.deepEqual(await data(third.db.from('favorites').select('listing_id')), []);

const conversation = await data(buyer.db.rpc('start_conversation',{ listing_uuid:listing.id }));
await data(buyer.db.rpc('send_message',{ conversation_uuid:conversation,message_body:'È disponibile?' }));
assert.equal((await data(seller.db.from('messages').select('body').eq('conversation_id',conversation).single())).body,
  'È disponibile?');
assert.deepEqual(await data(third.db.from('messages').select('id').eq('conversation_id',conversation)), []);
const offer = await data(buyer.db.rpc('propose_offer',{ conversation_uuid:conversation, amount:1000 }));
await data(seller.db.rpc('decide_offer',{ conversation_uuid:conversation,offer_uuid:offer,decision:'accepted' }));
assert.equal((await data(buyer.db.from('offers').select('status').eq('id',offer).single())).status,'accepted');
assert.ok((await third.db.rpc('moderate_listing',{ listing_uuid:listing.id,accepted:false })).error);
await data(operator.from('market_admins').insert({ user_id:third.id }));
assert.equal(await data(third.db.rpc('is_market_admin')),false);
const factor = await data(third.db.auth.mfa.enroll({ factorType:'totp',friendlyName:'Collaudo CI' }));
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const bits = [...factor.totp.secret.replace(/=+$/,'')].map(char =>
  alphabet.indexOf(char).toString(2).padStart(5,'0')).join('');
const keyBytes = Buffer.from(bits.match(/.{8}/g).map(byte => Number.parseInt(byte,2)));
const counter = Buffer.alloc(8);
counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
const digest = createHmac('sha1',keyBytes).update(counter).digest();
const otp = ((digest.readUInt32BE(digest.at(-1)&15)&0x7fffffff)%1000000).toString().padStart(6,'0');
await data(third.db.auth.mfa.challengeAndVerify({ factorId:factor.id,code:otp }));
assert.equal(await data(third.db.rpc('is_market_admin')),true);
console.log('Supabase locale: promozione reale a una sessione MFA AAL2 verificata.');

console.log('Supabase locale: accesso, Storage privato, moderazione, preferiti, chat e offerte verificati.');

await data(operator.from('commercial_settings').update({ sandbox_orders_enabled:true }).eq('singleton',true));
const stripeKey = process.env.MARKET_STRIPE_TEST_KEY;
if (stripeKey) {
  assert.ok(isStripeTestKey(stripeKey), 'È richiesta una chiave Stripe di test');
  const signingSecret = 'whsec_' + randomUUID();
  await data(seller.db.rpc('save_sandbox_listing_package', {
    item_uuid:listing.id, origin_postal:'27050', grams:750, length:30, width:20, height:15,
  }));
  const shippingProvider = sendcloud({
    apiKey:'fixture', apiSecret:'fixture',
    request:async (target, spec) => {
      if (target.pathname.endsWith('/service-points')) {
        assert.equal(target.searchParams.get('address_postal_code'),'00144');
        return Response.json({ data:{ results:[{
          id:12345, name:'Punto di collaudo', carrier:{ code:'fixture' }, address:{ country_code:'IT' },
        }] } });
      }
      assert.equal(target.pathname,'/api/v3/shipping-options');
      const body = JSON.parse(spec.body);
      assert.equal(body.from_address.postal_code,'27050');
      assert.equal(body.parcels[0].weight.value,'0.750');
      assert.equal(body.to_service_point.id,'12345');
      return Response.json({ data:[{ code:'pickup-fixture', carrier:{ code:'fixture' },
        quotes:[{ price:{ total:{ value:'6.50',currency:'EUR' } } }] }] });
    },
  });

  const safeTransport = value => typeof value === 'string' && /^[a-z0-9_]{1,80}$/i.test(value) ? value : undefined;
  const liveSandbox = createSandboxServer({
    supabaseUrl:url.href, publishableKey:env.ANON_KEY || env.PUBLISHABLE_KEY,
    serviceKey:env.SERVICE_ROLE_KEY || env.SECRET_KEY, stripeKey,
    webhookSecret:signingSecret, returnOrigin:'https://example.com', shippingProvider,
    // CI only: sanitized diagnostics for the real Stripe TEST adapter, without keys,
    // request bodies, response messages, identifiers or customer information.
    stripeRequest:async (target, options) => {
      try {
        const response = await fetch(target, options);
        const body = await response.clone().json().catch(() => ({}));
        const safeCode = value => typeof value === 'string' && /^[a-z0-9_]{1,80}$/i.test(value) ? value : undefined;
        if (!response.ok) console.error('Stripe sandbox diagnostic', JSON.stringify({
          httpStatus:response.status, errorType:safeCode(body.error?.type), errorCode:safeCode(body.error?.code),
          parameter:safeCode(body.error?.param),
        }));
        else if (target.endsWith('/checkout/sessions')) console.info('Stripe sandbox response validation', JSON.stringify({
          httpStatus: response.status, testMode:body.livemode === false, currency: safeCode(body.currency),
          totalCents: Number.isSafeInteger(body.amount_total) ? body.amount_total : undefined,
          testSessionId: /^cs_test_[a-z0-9_]+$/i.test(body.id ?? ''), expectedCheckoutHost: (() => { try { return new URL(body.url).origin === 'https://checkout.stripe.com'; } catch {return false;} })(),
        }));
        return response;
      } catch (error) {
        console.error('Stripe sandbox transport diagnostic', JSON.stringify({errorType:safeTransport(error?.name),causeCode:safeTransport(error?.cause?.code)}));
        throw error;
      }
    },
    refundsEnabled:process.env.MARKET_STRIPE_REFUND_CHECK === 'true',
  });
  async function stripe(path, method = 'GET', body) {
    const response = await fetch('https://api.stripe.com/v1/' + path, {
      method, body, headers: { authorization: 'Bearer ' + stripeKey },
      redirect:'error', signal:AbortSignal.timeout(10000),
    });
    assert.ok(response.ok, 'Stripe sandbox HTTP ' + response.status);
    return response.json();
  }
  try {
    liveSandbox.listen(0,'127.0.0.1');
    await once(liveSandbox,'listening');
    const base = 'http://127.0.0.1:' + liveSandbox.address().port;
    const { session } = await data(buyer.db.auth.getSession());
    const post = (path, body) => fetch(base+path, {
      method:'POST',
      headers:{ authorization:'Bearer '+session.access_token,'content-type':'application/json' },
      body:JSON.stringify(body),
    });
    const quotation = await post('/shipping/quotes', {
      listingId:listing.id, delivery:'pickup', toPostalCode:'00144', servicePointId:'12345',
    });
    assert.equal(quotation.status,200,'Preventivo di spedizione da fornitore simulato');
    const { data:[quote] } = await quotation.json();
    assert.equal(quote.cents,650);
    const response = await post('/checkout', {
      listingId:listing.id,offerId:offer,requestId:randomUUID(),fulfillment:'shipping',shippingQuoteId:quote.quoteId,
    });
    assert.equal(response.status,200,'Creazione della sessione sandbox');
    const started = await response.json();
    assert.match(started.id,/^cs_test_/);
    assert.equal(started.quote.totalCents,1770);
    const expired = await stripe('checkout/sessions/' + encodeURIComponent(started.id) + '/expire','POST');
    assert.equal(expired.livemode,false);
    assert.equal(expired.status,'expired');

    let event;
    for (let attempt = 0; attempt < 10 && !event; attempt++) {
      const feed = await stripe('events?type=checkout.session.expired&limit=100');
      event = feed.data.find(item => item.livemode === false && item.data?.object?.id === started.id);
      if (!event) await new Promise(resolve => setTimeout(resolve,1000));
    }
    assert.ok(event,'Stripe non ha restituito l’evento di scadenza della sessione');
    const body = JSON.stringify(event);
    const timestamp = Math.floor(Date.now()/1000);
    const signature = 't='+timestamp+',v1='+createHmac('sha256',signingSecret).update(timestamp+'.'+body).digest('hex');
    const deliver = () => fetch(base+'/webhook',{ method:'POST', headers:{ 'stripe-signature':signature }, body });
    assert.equal((await deliver()).status,200);
    assert.equal((await deliver()).status,200);
    const order = await data(buyer.db.from('sandbox_orders').select('state,total_cents,shipping_service_point_name').eq('id',started.orderId).single());
    assert.deepEqual(order,{ state:'expired',total_cents:1770,shipping_service_point_name:'Punto di collaudo' });
    console.log('Stripe sandbox: sessione con spedizione simulata creata e fatta scadere, evento Stripe riprodotto localmente e ordine aggiornato.');
    if (process.env.MARKET_STRIPE_REFUND_CHECK === 'true') {
      const fixtureListing = await data(operator.from('listings').insert({
        seller_id:seller.id,title:'Rimborso sandbox CI',description:'Dati sintetici',
        city:'Codevilla',category:'Casa',price_cents:100,status:'active',
      }).select('id').single());
      const fixtureOrder = await data(buyer.db.rpc('reserve_sandbox_order', {
        item_uuid:fixtureListing.id,request_uuid:randomUUID(),delivery:'in_person',
      }));
      const intent = await stripe('payment_intents','POST',new URLSearchParams({
        amount:String(fixtureOrder.total_cents),currency:'eur',payment_method:'pm_card_visa',confirm:'true',
        'automatic_payment_methods[enabled]':'true','automatic_payment_methods[allow_redirects]':'never',
        'metadata[order_id]':fixtureOrder.id,
      }));
      assert.ok(intent.livemode === false && intent.status === 'succeeded','Pagamento sintetico Stripe non riuscito');
      await data(operator.rpc('record_sandbox_payment', {
        order_uuid:fixtureOrder.id,event_id:'evt_'+randomUUID().replaceAll('-',''),event_kind:'paid',
        intent_id:intent.id,paid_cents:fixtureOrder.total_cents,payment_currency:'eur',
      }));
      await data(buyer.db.rpc('open_sandbox_buyer_dispute', {
        order_uuid:fixtureOrder.id,dispute_reason:'Richiesta sintetica di collaudo',
      }));
      const { session: adminSession } = await data(third.db.auth.getSession());
      const refund = () => fetch(base+'/refund', {
        method:'POST',
        headers:{ authorization:'Bearer '+adminSession.access_token,'content-type':'application/json' },
        body:JSON.stringify({ orderId:fixtureOrder.id }),
      });
      assert.equal((await refund()).status,202,'Stripe non ha accettato il rimborso sandbox');
      assert.equal((await refund()).status,202,'Il secondo tentativo non è stato idempotente');

      let refundedEvent;
      for (let attempt = 0; attempt < 15 && !refundedEvent; attempt++) {
        const feed = await stripe('events?type=charge.refunded&limit=100');
        refundedEvent = feed.data.find(item => item.livemode === false && item.data?.object?.payment_intent === intent.id);
        if (!refundedEvent) await new Promise(resolve => setTimeout(resolve,1000));
      }
      assert.ok(refundedEvent,'Stripe non ha restituito l’evento di rimborso');
      const refundBody = JSON.stringify(refundedEvent);
      const refundTimestamp = Math.floor(Date.now()/1000);
      const refundSignature = 't='+refundTimestamp+',v1='+
        createHmac('sha256',signingSecret).update(refundTimestamp+'.'+refundBody).digest('hex');
      const deliverRefund = () => fetch(base+'/webhook',{
        method:'POST', headers:{ 'stripe-signature':refundSignature }, body:refundBody,
      });
      assert.equal((await deliverRefund()).status,200);
      assert.equal((await deliverRefund()).status,200);
      const updated = await data(buyer.db.from('sandbox_orders').select('state').eq('id',fixtureOrder.id).single());
      assert.equal(updated.state,'refunded');
      await data(third.db.rpc('resolve_sandbox_buyer_dispute',{
        order_uuid:fixtureOrder.id,next_outcome:'refunded',explanation:'Rimborso sandbox confermato da Stripe',
      }));
      console.log('Stripe sandbox: rimborso integrale di prova confermato, replay idempotente e ordine rimborsato.');
    }

  } finally {
    await new Promise((resolve,reject) => liveSandbox.close(error => error ? reject(error) : resolve()));
  }
}

const secret = 'whsec_local_fixture';
const checkoutOrigin = 'http://localhost:3000';
const webhookLog = [];
const checkout = createSandboxServer({
  supabaseUrl:url.href, publishableKey:env.ANON_KEY || env.PUBLISHABLE_KEY,
  serviceKey:env.SERVICE_ROLE_KEY || env.SECRET_KEY, stripeKey:'sk_test_fixture',
  webhookSecret:secret, returnOrigin:checkoutOrigin,
  logWebhook: entry => webhookLog.push(entry),
  stripeRequest:async (target, options) => {
    assert.equal(target,'https://api.stripe.com/v1/checkout/sessions');
    assert.equal(options.body.get('line_items[0][price_data][unit_amount]'),'1000');
    assert.equal(options.body.get('line_items[1][price_data][unit_amount]'),'120');
    return Response.json({ id:'cs_test_fixture', currency:'eur', livemode:false, amount_total:1120,
      url:'https://checkout.stripe.com/c/pay/cs_test_fixture' });
  },
});
try {
  checkout.listen(0,'127.0.0.1');
  await once(checkout,'listening');
  const base = 'http://127.0.0.1:' + checkout.address().port;
  const { session } = await data(buyer.db.auth.getSession());
  const requestId = randomUUID();
  const create = () => fetch(base+'/checkout',{
    method:'POST',
    headers:{ origin:checkoutOrigin,authorization:'Bearer '+session.access_token,'content-type':'application/json' },
    body:JSON.stringify({ listingId:listing.id,offerId:offer,requestId,fulfillment:'tucano_fiere',pickupFairId:'fiere-ci',pickupDay }),
  });
  const first = await create();
  assert.equal(first.status,200);
  const started = await first.json();
  assert.equal(started.quote.totalCents,1120);
  assert.equal((await (await create()).json()).orderId,started.orderId);
  const event = JSON.stringify({ id:'evt_fixture',livemode:false,type:'checkout.session.completed',data:{
    object:{ payment_status:'paid',mode:'payment',livemode:false,currency:'eur',amount_total:1120,
      client_reference_id:started.orderId,metadata:{ order_id:started.orderId },payment_intent:'pi_fixture' },
  } });
  const timestamp = Math.floor(Date.now()/1000);
  const send = signature => fetch(base+'/webhook',{ method:'POST',headers:{ 'stripe-signature':signature },body:event });
  assert.equal((await send('invalid')).status,400);
  const signature = 't='+timestamp+',v1='+createHmac('sha256',secret).update(timestamp+'.'+event).digest('hex');
  assert.equal((await send(signature)).status,200);
  assert.equal((await send(signature)).status,200);
  assert.deepEqual(webhookLog.map(({ time, ...entry }) => entry), Array(2).fill({
    eventId: 'evt_fixture', eventType: 'checkout.session.completed', outcome: 'recorded',
  }));
  await data(buyer.db.rpc('confirm_sandbox_receipt',{ order_uuid:started.orderId }));
  const order = await data(buyer.db.from('sandbox_orders').select('state,pickup_day').eq('id',started.orderId).single());
  assert.equal(order.state,'received');
  assert.equal(order.pickup_day,pickupDay);
  const review = { order_uuid: started.orderId, stars: 5, review_comment: 'Consegna di prova' };
  await data(buyer.db.rpc('review_sandbox_order', review));
  await data(buyer.db.rpc('review_sandbox_order', review));
  const history = await data(seller.db.from('sandbox_orders')
    .select('listing_title,sandbox_order_reviews(rating,comment)').eq('id', started.orderId).single());
  assert.ok(history.listing_title);
  assert.deepEqual(history.sandbox_order_reviews, { rating: 5, comment: 'Consegna di prova' });
} finally {
  await new Promise((resolve,reject) => checkout.close(error => error ? reject(error) : resolve()));
}
console.log('Checkout: ordine, importi, conferma e replay verificati con un provider simulato.');

if (process.env.MARKET_BACKUP_RESTORE_CHECK === 'true') {
  const directory = await mkdtemp(join(tmpdir(), 'market-storage-backup-'));
  const backupPath = join(directory, 'fixture.png');
  const bucketName = 'restore-check-' + randomUUID();
  const source = await data(storage(operator).download(path));
  let bucketCreated = false;
  try {
    await writeFile(backupPath, Buffer.from(await source.arrayBuffer()), { mode: 0o600 });
    await data(operator.storage.createBucket(bucketName, { public: false }));
    bucketCreated = true;
    const target = operator.storage.from(bucketName);
    await data(target.upload(path, await readFile(backupPath), { contentType: source.type }));
    const restored = await data(target.download(path));
    assert.deepEqual(Buffer.from(await restored.arrayBuffer()), bytes);
    assert.ok((await anonymous.storage.from(bucketName).download(path)).error);
    console.log('Storage: foto ripristinata da backup, contenuto identico e accesso anonimo negato.');
  } finally {
    try {
      if (bucketCreated) {
        await data(operator.storage.from(bucketName).remove([path]));
        await data(operator.storage.deleteBucket(bucketName));
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

if (stripeKey && process.env.MARKET_PLAYWRIGHT_MODULE) {
  const { verifyStripePayment } = await import('./verify-stripe-payment.mjs');
  const paidListing = await data(operator.from('listings').insert({
    seller_id: seller.id, title: 'Ritiro a mano – prova Stripe', description: 'Articolo di collaudo',
    category: 'Casa', city: 'Codevilla', status: 'active',
    price_cents: process.env.MARKET_STRIPE_MANUAL === 'true' ? 100 : 1000,
  }).select('id').single());
  await verifyStripePayment({
    stripeKey, supabaseUrl:url.href, publishableKey:env.ANON_KEY || env.PUBLISHABLE_KEY,
    serviceKey:env.SERVICE_ROLE_KEY || env.SECRET_KEY, buyer:buyer.db, listingId:paidListing.id,
  });
}
