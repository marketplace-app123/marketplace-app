import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const buyer = '00000000-0000-0000-0000-000000000001';
const seller = '00000000-0000-0000-0000-000000000002';
const outsider = '00000000-0000-0000-0000-000000000003';
const listing = '00000000-0000-0000-0000-000000000010';

test('migrations enforce ownership, moderation, chat visibility, blocking and promotion timing', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema storage;
      create table auth.users(id uuid primary key,email_confirmed_at timestamptz default now());
      create function auth.uid() returns uuid language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
      $$;
      create function auth.jwt() returns jsonb language sql stable as $$
        select jsonb_build_object('aal',nullif(current_setting('request.jwt.claim.aal',true),''))
      $$;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
      alter table storage.objects enable row level security;
      create function storage.foldername(name text) returns text[] language sql immutable as $$
        select (string_to_array(name,'/'))[1:cardinality(string_to_array(name,'/'))-1]
      $$;
      create function storage.filename(name text) returns text language sql immutable as $$
        select regexp_replace(name,'.*/','')
      $$;
      grant usage on schema auth,storage to anon,authenticated;
      grant select,insert,update,delete on storage.objects to anon,authenticated;
    `);
    const migrations = (await readdir(new URL('../backend/migrations/', import.meta.url))).sort();
    for (const path of ['schema.sql', ...migrations.map(file => 'migrations/' + file)]) {
      await pg.exec(await readFile(new URL('../backend/' + path, import.meta.url), 'utf8'));
    }
    await pg.exec(`
      insert into auth.users(id) values ('${buyer}'),('${seller}'),('${outsider}');
      insert into public.profiles(id,display_name) values ('${buyer}','Acquirente'),('${seller}','Venditore'),('${outsider}','Terzo');
      insert into public.listings(id,seller_id,title,description,price_cents,category,city,status)
        values ('${listing}','${seller}','Un vaso','Descrizione',1000,'Casa','Roma','active');
      insert into public.listing_content_authorizations(listing_id,version) values ('${listing}','2026-12-10');
    `);
    async function actAs(id) {
      await pg.exec("reset role; set role authenticated; select set_config('request.jwt.claim.sub','" + id + "',false)");
    }
    await actAs(seller);
    const automatic = (await pg.query("insert into public.listings(seller_id,title,description,price_cents,category,city) values ($1,'Tavolo','Solo tavolo',69000,'Casa','Codevilla') returning id",[seller])).rows[0].id;
    const submit = "select public.submit_market_listing($1, '2026-12-10') as status";
    assert.equal((await pg.query('select public.submit_market_listing($1) as status',[automatic])).rows[0].status,'pending');
    await pg.query("insert into storage.objects(bucket_id,name) values ('listing-photos',$1)",[automatic + '/1']);
    await assert.rejects(pg.query('select public.submit_market_listing($1)',[automatic]), /Autorizzazione/);
    await actAs(outsider);
    await assert.rejects(pg.query(submit,[automatic]), /non disponibile/);
    await assert.rejects(pg.query('select public.auto_approve_market_listing($1,$2)',[automatic,seller]), /permission denied/);
    await actAs(seller);
    assert.equal((await pg.query(submit,[automatic])).rows[0].status,'active');
    assert.equal((await pg.query(submit,[automatic])).rows[0].status,'active');
    await pg.exec('reset role');
    assert.deepEqual((await pg.query('select channel from public.social_queue where listing_id=$1',[automatic])).rows, []);
    await actAs(seller);
    const promoted = (await pg.query("insert into public.listings(seller_id,title,description,price_cents,category,city) values ($1,'Tavolo in vendita','Solo tavolo',69000,'Casa','Codevilla') returning id",[seller])).rows[0].id;
    await pg.query("insert into storage.objects(bucket_id,name) values ('listing-photos',$1)",[promoted + '/1']);
    await pg.query('insert into public.listing_social_consents(listing_id) values ($1)',[promoted]);
    assert.equal((await pg.query(submit,[promoted])).rows[0].status,'active');
    assert.equal((await pg.query(submit,[promoted])).rows[0].status,'active');
    await pg.exec('reset role');
    assert.deepEqual((await pg.query('select channel,state from public.social_queue where listing_id=$1 order by channel',[promoted])).rows, [
      { channel:'facebook',state:'queued' },
      { channel:'instagram',state:'queued' },
    ]);
    for (const channel of ['facebook','instagram']) {
      const job = (await pg.query('select * from public.claim_social_job($1)',[channel])).rows[0];
      assert.equal(job.listing_id,promoted);
      await pg.query('select public.record_meta_publication($1,$2)',[job.id,'12345']);
      assert.deepEqual((await pg.query('select state,external_reference from public.social_queue where id=$1',[job.id])).rows,
        [{ state:'posted',external_reference:'12345' }]);
      await assert.rejects(pg.query('select public.record_meta_publication($1,$2)',[job.id,'12345']), /non disponibile/);
      assert.deepEqual((await pg.query('select * from public.claim_social_job($1)',[channel])).rows,[]);
    }
    await actAs(seller);
    await pg.query("select public.close_listing($1,'withdrawn')",[automatic]);
    await pg.query("select public.close_listing($1,'withdrawn')",[promoted]);
    await actAs(buyer);
    const reportId = (await pg.query("insert into public.reports(listing_id,reason) values ($1,'Motivo da verificare') returning id",[listing])).rows[0].id;
    const reviewReport = 'select public.review_market_report($1,$2,$3)';
    await assert.rejects(pg.query(reviewReport,[reportId,'reviewing',null]), /riservato/);
    await assert.rejects(pg.query("insert into public.reports(reported_user_id,reason,review_state) values ($1,'Motivo da verificare','reviewing')",[seller]), /permission denied/);
    const privacyRpc = "select public.request_market_privacy('export') as id";
    const privacyId = (await pg.query(privacyRpc)).rows[0].id;
    assert.equal((await pg.query(privacyRpc)).rows[0].id, privacyId);
    await pg.query("insert into public.privacy_requests(kind) values('deletion')");
    await assert.rejects(pg.query("update public.privacy_requests set state='completed'"), /permission denied/);
    await assert.rejects(pg.query("select public.set_market_privacy_state($1,'processing')", [privacyId]), /riservato/);
    await assert.rejects(pg.query("update public.listings set status='sold' where id=$1", [listing]), /permission denied/);
    await assert.rejects(pg.query("select public.close_listing($1,'sold')", [listing]), /non modificabile/);
    const start = "select public.start_conversation($1) as id";
    const { rows: [{ id }] } = await pg.query(start, [listing]);
    assert.equal((await pg.query(start, [listing])).rows[0].id, id);
    await pg.query("select public.send_message($1,'È disponibile a 12,50 €?')", [id]);
    for (const body of ['https://example.test', 'Pagamento su example.it/ritiro',
      'Scrivi a venditore@example.it', 'Usa example。it', 'Vai su 192.0.2.1']) {
      await assert.rejects(pg.query('select public.send_message($1,$2)', [id, body]), /link esterni/);
    }
    const offered = (await pg.query('select public.propose_offer($1,900) as id',[id])).rows[0].id;
    await assert.rejects(pg.query("select public.decide_offer($1,$2,'accepted')", [id,offered]), /non disponibile/);
    await actAs(outsider);
    assert.deepEqual((await pg.query('select * from public.offers')).rows, []);
    await assert.rejects(pg.query('select public.propose_offer($1,1000)', [id]), /non disponibili/);
    assert.deepEqual((await pg.query('select * from public.messages')).rows, []);
    await assert.rejects(pg.query("select public.send_message($1,'Messaggio di terzi')", [id]), /non disponibile/);
    await actAs(seller);
    const counter = (await pg.query('select public.propose_offer($1,950,$2) as id',[id,offered])).rows[0].id;
    await actAs(buyer);
    await pg.query("select public.decide_offer($1,$2,'accepted')", [id,counter]);
    assert.deepEqual((await pg.query('select status from public.offers order by amount_cents')).rows,
      [{ status: 'countered' }, { status: 'accepted' }]);
    await actAs(seller);
    await pg.query('insert into public.user_blocks(blocked_id) values ($1)', [buyer]);
    await pg.query("select public.edit_listing($1,'Vaso rivisto','Descrizione',1000,'Casa','Roma','sale')", [listing]);
    const firstSaturday = new Date();
    firstSaturday.setUTCDate(firstSaturday.getUTCDate() + 7 + (6 - firstSaturday.getUTCDay()));
    const sampleFairs = Array.from({ length: 10 }, (_, index) => {
      const date = new Date(firstSaturday);
      date.setUTCDate(date.getUTCDate() + index * 7);
      return { id: 'fair-' + index, name: 'Fiera di prova ' + index, days: [date.toISOString().slice(0, 10)] };
    });
    const selections = sampleFairs.map(fair => ({ fair_id: fair.id, day: fair.days[0] }));
    await assert.rejects(pg.query('select public.refresh_tucano_calendar($1::jsonb)', [JSON.stringify(sampleFairs)]), /permission denied/);
    await pg.exec('reset role; set role service_role');
    await pg.query('select public.refresh_tucano_calendar($1::jsonb)', [JSON.stringify(sampleFairs)]);
    await actAs(seller);
    await pg.query('select public.set_listing_fair_days($1,$2::jsonb,true)', [listing, JSON.stringify(selections)]);
    assert.equal((await pg.query('select * from public.listing_fair_days where listing_id=$1', [listing])).rows.length, 10);
    await assert.rejects(pg.query('select public.set_listing_fair_days($1,$2::jsonb,true)',
      [listing, JSON.stringify([{ ...selections[0], fair_id: 'invented' }])]), /calendario/);
    await pg.query("insert into storage.objects(bucket_id,name) values ('listing-photos',$1)", [listing + '/1']);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select * from public.listings')).rows, []);
    assert.deepEqual((await pg.query('select * from storage.objects')).rows, []);
    await assert.rejects(pg.query("select public.send_message($1,'Riprovo')", [id]), /non disponibile/);
    assert.equal((await pg.query('select launch_active from public.commercial_terms()')).rows[0].launch_active, false);
    await pg.exec("reset role; update public.commercial_settings set launched_at=now()-interval '89 days'");
    await actAs(buyer);
    assert.equal((await pg.query('select launch_active from public.commercial_terms()')).rows[0].launch_active, true);
    await pg.exec("reset role; update public.commercial_settings set launched_at=now()-interval '91 days'");
    await actAs(buyer);
    assert.equal((await pg.query('select launch_active from public.commercial_terms()')).rows[0].launch_active, false);
    await pg.exec("reset role");
    await pg.query('insert into public.market_admins values ($1)', [outsider]);
    await actAs(outsider);
    await assert.rejects(pg.query("select public.moderate_listing($1,true)", [listing]), /riservato/);
    assert.equal((await pg.query('select id from public.privacy_requests')).rows.length, 0);
    await assert.rejects(pg.query("select public.set_market_privacy_state($1,'processing')", [privacyId]), /riservato/);
    await pg.exec("select set_config('request.jwt.claim.aal','aal2',false)");
    await assert.rejects(pg.query("select public.set_market_privacy_state($1,'completed')", [privacyId]), /stato/);
    await pg.query("select public.set_market_privacy_state($1,'processing')", [privacyId]);
    await pg.query("select public.set_market_privacy_state($1,'completed')", [privacyId]);
    assert.deepEqual((await pg.query("select details->>'state' as state from public.admin_activity where target=$1 order by id", [privacyId])).rows,
      [{ state: 'processing' }, { state: 'completed' }]);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select state from public.privacy_requests where id=$1', [privacyId])).rows,
      [{ state: 'completed' }]);
    assert.notEqual((await pg.query(privacyRpc)).rows[0].id, privacyId);
    await actAs(outsider);

    await assert.rejects(pg.query(reviewReport,[reportId,'dismissed','Decisione di prova']), /non disponibile/);
    await pg.query(reviewReport,[reportId,'reviewing',null]);
    await assert.rejects(pg.query(reviewReport,[reportId,'dismissed','breve']), /non disponibile/);
    await pg.query(reviewReport,[reportId,'dismissed','Decisione di prova']);
    await assert.rejects(pg.query(reviewReport,[reportId,'reviewing',null]), /non disponibile/);
    assert.equal((await pg.query("select count(*)::integer as count from public.admin_activity where action='report.review' and target=$1",
      [reportId])).rows[0].count,2);
    await actAs(seller);
    assert.deepEqual((await pg.query('select decision_reason from public.reports where id=$1',[reportId])).rows,[]);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select decision_reason from public.reports where id=$1',[reportId])).rows,
      [{ decision_reason:'Decisione di prova' }]);
    await actAs(outsider);
    await pg.query("select public.moderate_listing($1,true)", [listing]);
    await pg.query("select public.confirm_exhibitor_attendance($1,'tucano-1',now()-interval '29 days')",[seller]);
    await pg.query("select public.confirm_exhibitor_attendance($1,'tucano-2',now()-interval '31 days')",[buyer]);
    await actAs(buyer);
    assert.equal((await pg.query('select exhibitor_eligible from public.commercial_terms()')).rows[0].exhibitor_eligible,false);
    await actAs(seller);
    assert.equal((await pg.query('select exhibitor_eligible from public.commercial_terms()')).rows[0].exhibitor_eligible,true);
    assert.equal((await pg.query('select public.is_verified_exhibitor($1) as verified',[seller])).rows[0].verified,true);
    const promotionRequest = '00000000-0000-0000-0000-000000000033';
    const promotion = "select (public.claim_free_promotion('featured',$1,$2)).*";
    const grant = (await pg.query(promotion,[listing,promotionRequest])).rows[0];
    assert.equal(grant.entitlement,'exhibitor');
    assert.equal((await pg.query(promotion,[listing,promotionRequest])).rows[0].id,grant.id);
    await assert.rejects(pg.query(promotion,[listing,'00000000-0000-0000-0000-000000000034']),/Quota/);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select * from public.free_promotion_claims')).rows,[]);
    await actAs(outsider);
    const counts = (await pg.query('select public.market_admin_counts() as counts')).rows[0].counts;
    assert.equal(counts.active, 1);
    assert.equal(counts.users, 3);
    await actAs(seller);
    assert.equal((await pg.query('select number from public.founding_sellers')).rows[0].number, 1);
    await pg.query('insert into public.listing_social_consents(listing_id) values ($1)', [listing]);
    await pg.query("insert into public.privacy_requests(kind) values ('export')");
    await assert.rejects(pg.query("insert into public.privacy_requests(kind,state) values ('deletion','completed')"), /permission denied/);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select id from public.privacy_requests where requester_id=$1', [seller])).rows, []);
    await assert.rejects(pg.query("select public.claim_social_job('facebook')"), /permission denied/);
    await actAs(outsider);
    await pg.query("select public.enqueue_social($1,'facebook',now())", [listing]);
    await pg.query("select public.enqueue_social($1,'instagram',now())", [listing]);
    await pg.exec("reset role; set role service_role");
    const claimed = await pg.query("select * from public.claim_social_job('facebook')");
    assert.equal(claimed.rows[0].state,'claimed');
    await pg.query("select public.finish_social_submission($1,'submitted')",[claimed.rows[0].id]);
    await assert.rejects(pg.query("select public.finish_social_submission($1,'submitted')",[claimed.rows[0].id]),/non disponibile/);
    assert.deepEqual((await pg.query("select * from public.claim_social_job('facebook')")).rows, []);
    await actAs(seller);
    await pg.query('delete from public.listing_social_consents where listing_id=$1', [listing]);
    await pg.exec("reset role; set role service_role");
    assert.deepEqual((await pg.query("select * from public.claim_social_job('instagram')")).rows, []);
    await pg.exec("reset role");
    assert.equal((await pg.query("select state from public.social_queue where channel='instagram' and listing_id=$1",[listing])).rows[0].state,'cancelled');
    await actAs(seller);
    await pg.query('delete from public.user_blocks where blocked_id=$1', [buyer]);
    const requestId = '00000000-0000-0000-0000-000000000022';
    const reserve = "select (public.reserve_sandbox_order($1,$2,'in_person')).*";
    await actAs(buyer);
    await assert.rejects(pg.query(reserve, [listing,requestId]), /disabilitati/);
    await pg.exec('reset role; update public.commercial_settings set sandbox_orders_enabled=true');
    await actAs(buyer);
    const savePackage = "select public.save_sandbox_listing_package($1,'27050',500,20,10,5)";
    await assert.rejects(pg.query(savePackage,[listing]), /non disponibile/);
    await actAs(seller);
    await assert.rejects(pg.query("select public.save_sandbox_listing_package($1,'27050',0,20,10,5)",[listing]), /non validi/);
    await pg.query(savePackage,[listing]);
    const packageRow = (await pg.query('select * from public.sandbox_listing_packages')).rows[0];
    assert.equal(packageRow.weight_grams,500);
    await pg.query(savePackage,[listing]);
    assert.equal((await pg.query('select revision from public.sandbox_listing_packages')).rows[0].revision,packageRow.revision);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select * from public.sandbox_listing_packages')).rows,[]);
    const shipListing = '00000000-0000-0000-0000-000000000075';
    const shipRequest = '00000000-0000-0000-0000-000000000076';
    const shipQuote = '00000000-0000-0000-0000-000000000077';
    const ship = "select (public.reserve_shipped_sandbox_order($1,$2,$3,null)).*";
    await pg.exec('reset role');
    await pg.query(`insert into public.listings(id,seller_id,title,description,price_cents,category,city,status)
      values ($1,$2,'Sedia','Descrizione',1000,'Casa','Roma','active')`, [shipListing,seller]);
    await actAs(seller);
    await pg.query(savePackage,[shipListing]);
    await pg.exec('reset role');
    await pg.query(`insert into public.sandbox_shipping_quotes
      (id,buyer_id,listing_id,listing_updated_at,shipping_cents,service_code,delivery,origin_postal_code,destination_postal_code,packages,expires_at,package_revision,service_point_id,service_point_name)
      select $1,$2,id,updated_at,650,'fixture','pickup','27050','00144','[{}]',now()-interval '1 minute',parcel.revision,'12345','Punto di prova'
      from public.listings item join public.sandbox_listing_packages parcel on parcel.listing_id=item.id where item.id=$3`, [shipQuote,buyer,shipListing]);
    await actAs(buyer);
    await assert.rejects(pg.query(ship, [shipListing,shipRequest,shipQuote]), /scaduto/);
    await assert.rejects(pg.query('select * from public.sandbox_shipping_quotes'), /permission denied/);
    await pg.exec("reset role; update public.sandbox_shipping_quotes set expires_at=now()+interval '10 minutes'");
    await actAs(outsider);
    await assert.rejects(pg.query(ship, [shipListing,shipRequest,shipQuote]), /non disponibile/);
    await actAs(buyer);
    await assert.rejects(pg.query(ship, [listing,shipRequest,shipQuote]), /non disponibile/);
    await actAs(seller);
    await pg.query("select public.save_sandbox_listing_package($1,'27050',600,20,10,5)",[shipListing]);
    await actAs(buyer);
    await assert.rejects(pg.query(ship, [shipListing,shipRequest,shipQuote]), /pacco è cambiato/);
    await pg.exec('reset role');
    await pg.query('update public.sandbox_shipping_quotes q set package_revision=p.revision from public.sandbox_listing_packages p where q.listing_id=p.listing_id and q.id=$1',[shipQuote]);
    await actAs(buyer);
    const shipped = (await pg.query(ship, [shipListing,shipRequest,shipQuote])).rows[0];
    assert.equal(shipped.total_cents,1770);
    assert.equal(shipped.fulfillment,'shipping');
    assert.equal(shipped.shipping_destination_postal_code,'00144');
    assert.equal(shipped.shipping_service_point_id,'12345');
    assert.equal(shipped.shipping_service_point_name,'Punto di prova');
    assert.equal((await pg.query(ship, [shipListing,shipRequest,shipQuote])).rows[0].id,shipped.id);
    await assert.rejects(pg.query(reserve, [shipListing,shipRequest]), /diversa/);
    const pruneQuotes = 'select public.prune_expired_sandbox_shipping_quotes() as removed';
    await assert.rejects(pg.query(pruneQuotes), /permission denied/);
    await pg.exec('reset role');
    await pg.query("update public.sandbox_shipping_quotes set expires_at=now()-interval '1 minute' where id=$1",[shipQuote]);
    await pg.query(`insert into public.sandbox_shipping_quotes
      (buyer_id,listing_id,listing_updated_at,shipping_cents,service_code,delivery,origin_postal_code,destination_postal_code,packages,expires_at,service_point_id,service_point_name)
      select buyer_id,listing_id,listing_updated_at,shipping_cents,service_code,delivery,origin_postal_code,destination_postal_code,packages,expiry,service_point_id,service_point_name
      from public.sandbox_shipping_quotes cross join (values
        (now()-interval '1 minute'),(now()+interval '1 minute')) dates(expiry) where id=$1`, [shipQuote]);
    await pg.exec('set role service_role');
    await pg.query("select public.record_sandbox_payment($1,'evt_tracking','paid','pi_tracking',1770,'eur')",[shipped.id]);
    assert.equal((await pg.query(pruneQuotes)).rows[0].removed,1);
    assert.equal((await pg.query(pruneQuotes)).rows[0].removed,0);
    await pg.exec('reset role');
    assert.equal((await pg.query('select count(*)::integer as count from public.sandbox_shipping_quotes')).rows[0].count,2);
    await actAs(buyer);

    const setTracking = 'select public.set_sandbox_shipment_tracking($1,$2)';
    await assert.rejects(pg.query(setTracking,[shipped.id,'TEST-123']), /non disponibile/);
    await actAs(seller);
    await assert.rejects(pg.query(setTracking,[shipped.id,'https://example.test']), /non valido/);
    await pg.query(setTracking,[shipped.id,' TEST-123 ']);
    await actAs(outsider);
    await pg.exec("select set_config('request.jwt.claim.aal','aal1',false)");
    assert.deepEqual((await pg.query('select shipment_tracking_code from public.sandbox_orders where id=$1',[shipped.id])).rows,[]);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select shipment_tracking_code from public.sandbox_orders where id=$1',[shipped.id])).rows,
      [{ shipment_tracking_code:'TEST-123' }]);
    await pg.exec("select set_config('request.jwt.claim.aal','aal2',false)");
    const pickupReserve = "select (public.reserve_sandbox_order($1,$2,'tucano_fiere',null,$3,$4)).*";
    await assert.rejects(pg.query(pickupReserve, [listing,requestId,'invented',selections[0].day]), /ritiro in fiera/);
    const pickupArgs = [listing,requestId,selections[0].fair_id,selections[0].day];
    const order = (await pg.query(pickupReserve, pickupArgs)).rows[0];
    assert.equal(order.pickup_fair_id, selections[0].fair_id);
    assert.equal(order.total_cents,1120);
    assert.equal((await pg.query(pickupReserve, pickupArgs)).rows[0].id, order.id);
    await assert.rejects(pg.query("select public.record_sandbox_payment($1,'evt_fake','paid','pi_fake',1120,'eur')",[order.id]), /permission denied/);
    await actAs(outsider);
    await pg.exec("select set_config('request.jwt.claim.aal','aal1',false)");
    assert.deepEqual((await pg.query('select * from public.sandbox_orders')).rows,[]);
    await assert.rejects(pg.query(reserve,[listing,'00000000-0000-0000-0000-000000000023']), /unique constraint/);
    await actAs(seller);
    await assert.rejects(pg.query("select public.close_listing($1,'sold')",[listing]), /ordine di prova/);
    await pg.exec('reset role; set role service_role');
    const capture = "select public.record_sandbox_payment($1,'evt_fixture','paid','pi_fixture',$2,'eur')";
    await assert.rejects(pg.query(capture,[order.id,1100]), /non coerente/);
    await pg.query(capture,[order.id,1120]);
    await pg.query(capture,[order.id,1120]);
    await actAs(seller);
    assert.equal((await pg.query('select status from public.listings where id=$1',[listing])).rows[0].status,'sold');
    await assert.rejects(pg.query('select public.confirm_sandbox_receipt($1)',[order.id]), /non disponibile/);
    await actAs(buyer);
    const review = "select public.review_sandbox_order($1,$2,$3)";
    await assert.rejects(pg.query(review,[order.id,5,'Ottimo']), /ricezione/);
    await pg.query('select public.confirm_sandbox_receipt($1)',[order.id]);
    assert.ok(order.listing_title);
    await assert.rejects(pg.query(review,[order.id,0,'']), /non validi/);
    await pg.query(review,[order.id,5,' Ottimo ']);
    await pg.query(review,[order.id,5,'Ottimo']);
    await assert.rejects(pg.query(review,[order.id,4,'Altro']), /già inviato/);
    await actAs(seller);
    assert.deepEqual((await pg.query('select rating,comment from public.sandbox_order_reviews')).rows,
      [{ rating:5,comment:'Ottimo' }]);
    await assert.rejects(pg.query(review,[order.id,5,'Ottimo']), /ricezione/);
    await actAs(outsider);
    assert.deepEqual((await pg.query('select * from public.sandbox_order_reviews')).rows,[]);
    await actAs(buyer);
    assert.equal((await pg.query('select state from public.sandbox_orders where listing_id=$1',[listing])).rows[0].state,'received');
    const dispute = 'select public.open_sandbox_buyer_dispute($1,$2)';
    const reason = 'Pacco non ricevuto';
    await actAs(seller);
    await assert.rejects(pg.query(dispute,[shipped.id,reason]), /non disponibile/);
    await actAs(buyer);
    await assert.rejects(pg.query(dispute,[shipped.id,'breve']), /caratteri/);
    await pg.query(dispute,[shipped.id,reason]);
    await pg.query(dispute,[shipped.id,reason]);
    assert.deepEqual((await pg.query('select reason from public.sandbox_buyer_disputes')).rows,[{ reason }]);
    await assert.rejects(pg.query('select public.confirm_sandbox_receipt($1)',[shipped.id]), /non disponibile/);
    await actAs(seller);
    assert.deepEqual((await pg.query('select reason from public.sandbox_buyer_disputes')).rows,[]);
    await pg.exec("reset role; set role service_role");
    await pg.query("select public.record_sandbox_payment($1,'evt_chargeback','disputed','pi_tracking',null,'eur')",[shipped.id]);
    await pg.exec("reset role; update public.sandbox_orders set received_at=now()-interval '30 days' where id='"+order.id+"'");
    await actAs(buyer);
    await assert.rejects(pg.query(dispute,[order.id,reason]), /non disponibile/);
    await actAs(outsider);
    await pg.exec("select set_config('request.jwt.claim.aal','aal1',false)");
    assert.deepEqual((await pg.query('select reason from public.sandbox_buyer_disputes')).rows,[]);
    await pg.exec("select set_config('request.jwt.claim.aal','aal2',false)");
    assert.deepEqual((await pg.query('select reason from public.sandbox_buyer_disputes')).rows,[{ reason }]);
    const resolve = 'select public.resolve_sandbox_buyer_dispute($1,$2,$3)';
    const explanation = 'Esito del controllo di prova';
    await actAs(buyer);
    await assert.rejects(pg.query(resolve,[shipped.id,'dismissed',explanation]), /riservato/);
    await actAs(outsider);
    await assert.rejects(pg.query(resolve,[shipped.id,'dismissed',explanation]), /gestore/);
    await assert.rejects(pg.query(resolve,[shipped.id,'refunded',explanation]), /conferma del rimborso/);
    await pg.exec('reset role; set role service_role');
    await pg.query("select public.record_sandbox_payment($1,'evt_refunded','refunded','pi_tracking',1770,'eur')",[shipped.id]);
    await pg.query("select public.record_sandbox_payment($1,'evt_refundagain','refunded','pi_tracking',1770,'eur')",[shipped.id]);
    await pg.query("select public.record_sandbox_payment($1,'evt_paidagain','paid','pi_tracking',1770,'eur')",[shipped.id]);
    await assert.rejects(pg.query("select public.record_sandbox_payment($1,'evt_wrongamount','paid','pi_tracking',1769,'eur')",
      [shipped.id]), /non coerente/);
    await assert.rejects(pg.query("select public.record_sandbox_payment($1,'evt_wrongintent','paid','pi_other',1770,'eur')",
      [shipped.id]), /non coerente/);

    await actAs(outsider);
    await pg.query(resolve,[shipped.id,'refunded',explanation]);
    await assert.rejects(pg.query(resolve,[shipped.id,'refunded',explanation]), /già chiusa/);
    await pg.exec('reset role');
    await pg.query('update public.sandbox_orders set received_at=now() where id=$1',[order.id]);
    await actAs(buyer);
    await pg.query(dispute,[order.id,'Articolo da verificare']);
    await actAs(outsider);
    const requestRefund = 'select (public.request_sandbox_dispute_refund($1)).id';
    await assert.rejects(pg.query(requestRefund,[shipped.id]), /non disponibile/);
    await actAs(buyer);
    await assert.rejects(pg.query(requestRefund,[order.id]), /riservato/);
    await actAs(outsider);
    await pg.query(requestRefund,[order.id]);
    await pg.query(requestRefund,[order.id]);
    await assert.rejects(pg.query(resolve,[order.id,'dismissed',explanation]), /riconciliato/);
    assert.equal((await pg.query('select count(*)::integer as count from public.admin_activity where action=$1',
      ['sandbox.refund.requested'])).rows[0].count,1);
    await pg.exec('reset role');
    await pg.query("update public.sandbox_buyer_disputes set refund_requested_at=now()-interval '24 hours' where order_id=$1",[order.id]);
    await actAs(outsider);
    await assert.rejects(pg.query(requestRefund,[order.id]), /riconciliare/);
    await pg.exec('reset role');
    await pg.query('update public.sandbox_buyer_disputes set refund_requested_at=null where order_id=$1',[order.id]);
    await actAs(outsider);
    await pg.query(resolve,[order.id,'dismissed',explanation]);
    assert.equal((await pg.query('select count(*)::integer as count from public.admin_activity where action=$1',
      ['sandbox.dispute.resolved'])).rows[0].count,2);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select state from public.sandbox_orders where id=$1',[order.id])).rows,[{ state:'received' }]);
    assert.deepEqual((await pg.query('select outcome,outcome_reason from public.sandbox_buyer_disputes order by outcome')).rows,
      [{ outcome:'dismissed',outcome_reason:explanation },{ outcome:'refunded',outcome_reason:explanation }]);

    const unsafeListing = '00000000-0000-0000-0000-000000000081';
    await pg.exec('reset role');
    await pg.query(`insert into public.listings(id,seller_id,title,description,price_cents,category,city,status)
      values ($1,$2,'Prova moderazione','Descrizione',1000,'Casa','Roma','active')`,[unsafeListing,seller]);
    await actAs(buyer);
    const flagged = (await pg.query("insert into public.reports(listing_id,reason) values ($1,'Motivo da verificare') returning id",[unsafeListing])).rows[0].id;
    const delist = 'select public.remove_reported_listing($1,$2)';
    await assert.rejects(pg.query(delist,[flagged,explanation]), /riservato/);
    await actAs(outsider);
    await assert.rejects(pg.query(delist,[flagged,explanation]), /segnalazione/i);
    await pg.query(reviewReport,[flagged,'reviewing',null]);
    await pg.query(delist,[flagged,explanation]);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select id from public.listings where id=$1',[unsafeListing])).rows,[]);
    assert.deepEqual((await pg.query('select review_state from public.reports where id=$1',[flagged])).rows,
      [{ review_state:'action_taken' }]);
    await actAs(seller);
    assert.deepEqual((await pg.query('select status from public.listings where id=$1',[unsafeListing])).rows,[{ status:'rejected' }]);
    const newReport = "insert into public.reports(listing_id,reason) values ($1,'Motivo da verificare')";
    await assert.rejects(pg.query(newReport,[unsafeListing]), /diversi dal tuo profilo/);
    await assert.rejects(pg.query("insert into public.reports(reported_user_id,reason) values ($1,'Motivo da verificare')",
      [seller]), /diversi dal tuo profilo/);
    await pg.exec('reset role');
    const { rows: reportFixtures } = await pg.query(`insert into public.listings(seller_id,title,description,price_cents,category,city,status)
      select $1,'Prova segnalazioni '||n,'Descrizione',1000,'Casa','Roma','active'
      from generate_series(1,9) n returning id`,[seller]);
    await actAs(buyer);
    for (const fixture of reportFixtures.slice(0,8)) await pg.query(newReport,[fixture.id]);
    await assert.rejects(pg.query(newReport,[reportFixtures[8].id]), /limite di segnalazioni/);
    await pg.exec("reset role; update public.reports set created_at=now()-interval '25 hours'");
    await actAs(buyer);
    await pg.query(newReport,[reportFixtures[8].id]);
    const restrict = 'select public.set_market_account_restriction($1,$2,$3)';
    const target = reportFixtures[0].id;
    await assert.rejects(pg.query(restrict,[seller,true,explanation]), /riservato/);
    await actAs(outsider);
    await assert.rejects(pg.query(restrict,[outsider,true,explanation]), /non disponibili/);
    await pg.query(restrict,[seller,true,explanation]);
    const restrictionReason = 'select reason from public.market_account_restrictions where user_id=$1';
    await actAs(buyer);
    assert.deepEqual((await pg.query(restrictionReason, [seller])).rows, []);
    assert.deepEqual((await pg.query('select id from public.listings where id=$1',[target])).rows,[]);
    await assert.rejects(pg.query(reserve,[target,requestId.replace(/22$/,'99')]), /non disponibile/);
    await assert.rejects(pg.query(start,[target]), /non disponibile/);
    await assert.rejects(pg.query("select public.send_message($1,'Nuovo messaggio')",[id]), /non disponibile/);
    await actAs(seller);
    assert.deepEqual((await pg.query(restrictionReason, [seller])).rows, [{ reason: explanation }]);
    assert.deepEqual((await pg.query('select id from public.listings where id=$1',[target])).rows,[{ id:target }]);
    await assert.rejects(pg.query(`insert into public.listings(seller_id,title,description,price_cents,category,city)
      values ($1,'Nuovo articolo','Descrizione',1000,'Casa','Roma')`,[seller]), /Account limitato/);
    await actAs(outsider);
    await pg.query(restrict,[seller,false,explanation]);
    await actAs(seller);
    assert.deepEqual((await pg.query(restrictionReason, [seller])).rows, []);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select id from public.listings where id=$1',[target])).rows,[{ id:target }]);
    const initialRequest = '00000000-0000-0000-0000-000000000091';
    const retryRequest = '00000000-0000-0000-0000-000000000092';
    const reserved = (await pg.query(reserve, [target, initialRequest])).rows[0];
    await assert.rejects(pg.query(reserve, [target, retryRequest]), /unique constraint/);
    await pg.exec('reset role; set role service_role');
    const expire = "select public.record_sandbox_payment($1,'evt_expiredfixture','expired',null,null,'eur')";
    await pg.query(expire, [reserved.id]);
    await pg.query(expire, [reserved.id]);
    await assert.rejects(pg.query(
      "select public.record_sandbox_payment($1,'evt_paidafterexpiry','paid','pi_late',1120,'eur')", [reserved.id]),
      /non coerente/);
    await actAs(buyer);
    assert.deepEqual((await pg.query('select state from public.sandbox_orders where id=$1', [reserved.id])).rows,
      [{ state: 'expired' }]);
    const replacement = (await pg.query(reserve, [target, retryRequest])).rows[0];
    assert.notEqual(replacement.id, reserved.id);
    assert.equal(replacement.state, 'reserved');
  } finally {
    await pg.close();
  }
});
