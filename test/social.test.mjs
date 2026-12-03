import test from 'node:test';
import assert from 'node:assert/strict';
import { editorialSeries, makeWebhook, selectEditorial } from '../backend/social/make.mjs';

const listing = { id:'00000000-0000-0000-0000-000000000001', status:'active', title:'Vaso',
  description:'Descrizione', price_cents:900, category:'Casa' };
const context = { listing, consent:true,
  job:{ id:'00000000-0000-0000-0000-000000000002',listing_id:listing.id,channel:'instagram' },
  publicOrigin:'https://example.test', imageOrigin:'https://storage.example.test',
  images:['https://storage.example.test/listing/1'],
};

test('Make remains opt-in and accepts only active, consenting listings with approved media origins', async () => {
  let calls = 0;
  const settings = { url:'https://hook.eu1.make.com/testhook',apiKey:'fixture',
    request:async (url, options) => {
      calls++;
      assert.equal(options.headers['x-make-apikey'],'fixture');
      assert.equal(JSON.parse(options.body).destination,'https://example.test/?annuncio=' + listing.id);
      return new Response('Accepted');
    },
  };
  await assert.rejects(makeWebhook(settings).submit(context),/disabilitato/);
  const enabled = makeWebhook({ ...settings,enabled:true });
  await assert.rejects(enabled.submit({ ...context,consent:false }),/non idoneo/);
  await assert.rejects(enabled.submit({ ...context,listing:{ ...listing,status:'sold' } }),/non idoneo/);
  await assert.rejects(enabled.submit({ ...context,images:['https://unrelated.test/img'] }),/non autorizzata/);
  assert.deepEqual(await enabled.submit(context), { status:'accepted_by_webhook',reference:context.job.id });
  assert.equal(calls,1);
});

test('editorial selection skips repeat, expired, expensive and unconsented items and alternates sellers', () => {
  const direct = (id, seller, extra = {}) => ({ ...listing,id,seller_id:seller,kind:'sale',socialConsent:true,...extra });
  const now = Date.parse('2026-03-01T10:00:00Z');
  const input = [
    direct('a','1'),direct('b','1'),direct('c','2',{ category:'Vintage' }),
    direct('d','3',{ expires_at:'2026-02-01' }),direct('e','3',{ socialConsent:false }),
    direct('f','3',{ price_cents:1000 }),direct('g','3'),
  ];
  assert.deepEqual(selectEditorial(editorialSeries[1],input,['g'],now).map(item=>item.id),['a','c','b']);
});
