import test from 'node:test';
import assert from 'node:assert/strict';
import { editorialSeries, makeWebhook, selectEditorial } from '../backend/social/make.mjs';
import { dispatchSocialJob } from '../backend/social/dispatch.mjs';

const listing = { id:'00000000-0000-0000-0000-000000000001', status:'active', title:'Vaso',
  description:'Descrizione', price_cents:900, category:'Casa' };
const context = { listing, consent:true,
  job:{ id:'00000000-0000-0000-0000-000000000002',listing_id:listing.id,channel:'instagram' },
  publicOrigin:'https://example.test', imageOrigin:'https://storage.example.test',
  images:['https://storage.example.test/listing/1'],
};

test('social dispatcher reads consent separately from fair dates', async () => {
  const fairs = [{ day:'2027-01-09', pickup:true, tucano_fair_days:{ name:'Grande Mercatino', hours:'09:00–18:30' } }];
  for (const consent of [null, { listing_id:listing.id }]) {
    const records = { listings:listing, listing_social_consents:consent, listing_fair_days:fairs };
    const finished = [];
    const submitted = [];
    const db = {
      rpc(name, args) {
        if (name === 'claim_social_job') return { data:[context.job] };
        assert.equal(name,'finish_social_submission');
        finished.push(args.next_state);
        return { data:null };
      },
      from(table) {
        return {
          select() { return this; },
          eq() { return this; },
          gte() { return this; },
          maybeSingle() { return { data:records[table] }; },
          order() { return { data:records[table] }; },
        };
      },
      storage:{ from:() => ({
        list:() => ({ data:[{ id:'photo',name:'photo.jpg' }] }),
        createSignedUrls:() => ({ data:[{ signedUrl:context.images[0] }] }),
      }) },
    };
    const result = await dispatchSocialJob({
      db, channel:context.job.channel, publicOrigin:context.publicOrigin, imageOrigin:context.imageOrigin,
      webhook:{ submit:payload => submitted.push(payload) },
    });
    assert.equal(result.state,consent ? 'submitted' : 'cancelled');
    assert.deepEqual(finished,[result.state]);
    assert.equal(submitted.length,consent ? 1 : 0);
    if (consent) assert.deepEqual(submitted[0].fairs,[{
      name:'Grande Mercatino', day:'2027-01-09', hours:'09:00–18:30', pickup:true,
    }]);
  }
});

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

test('video channels send an authenticated storage URL and explicit test mode', async () => {
  const job = { ...context.job,channel:'tiktok' };
  const videoUrl = context.imageOrigin + '/storage/v1/object/sign/listing-promo-videos/' + job.id + '.mp4?token=fixture';
  let requests = 0;
  const webhook = makeWebhook({ url:'https://hook.eu1.make.com/testhook',apiKey:'fixture',enabled:true,
    request:async (_url, { body }) => {
      requests++;
      const payload = JSON.parse(body);
      assert.equal(payload.video_url,videoUrl);
      assert.equal(payload.test_mode,true);
      assert.equal(payload.channel,'tiktok');
      return new Response('Accepted');
    },
  });
  await assert.rejects(webhook.submit({ ...context,job }),/Invalid URL/);
  await assert.rejects(webhook.submit({ ...context,job,videoUrl:videoUrl.replace('storage.example.test','unrelated.test') }),/non autorizzato/);
  await webhook.submit({ ...context,job,videoUrl });
  assert.equal(requests,1);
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
