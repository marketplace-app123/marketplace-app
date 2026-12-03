import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const buyer = '00000000-0000-0000-0000-000000000001';
const seller = '00000000-0000-0000-0000-000000000002';
const outsider = '00000000-0000-0000-0000-000000000003';
const listing = '00000000-0000-0000-0000-000000000010';

test('migrations enforce ownership, moderation, chat visibility, blocking and promotion timing', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
      create role anon; create role authenticated;
      create schema auth; create schema storage;
      create table auth.users(id uuid primary key);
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
      alter default privileges in schema public grant select,insert,update,delete on tables to anon,authenticated;
    `);
    for (const path of ['schema.sql', 'migrations/002_marketplace.sql', 'migrations/003_commercial_policy.sql', 'migrations/004_operations.sql']) {
      await pg.exec(await readFile(new URL('../backend/' + path, import.meta.url), 'utf8'));
    }
    await pg.exec(`
      insert into auth.users values ('${buyer}'),('${seller}'),('${outsider}');
      insert into public.profiles(id,display_name) values ('${buyer}','Acquirente'),('${seller}','Venditore'),('${outsider}','Terzo');
      insert into public.listings(id,seller_id,title,description,price_cents,category,city,status)
        values ('${listing}','${seller}','Un vaso','Descrizione',1000,'Casa','Roma','active');
    `);
    async function actAs(id) {
      await pg.exec("reset role; set role authenticated; select set_config('request.jwt.claim.sub','" + id + "',false)");
    }
    await actAs(buyer);
    await assert.rejects(pg.query("update public.listings set status='sold' where id=$1", [listing]), /permission denied/);
    await assert.rejects(pg.query("select public.close_listing($1,'sold')", [listing]), /non modificabile/);
    const start = "select public.start_conversation($1) as id";
    const { rows: [{ id }] } = await pg.query(start, [listing]);
    assert.equal((await pg.query(start, [listing])).rows[0].id, id);
    await pg.query("select public.send_message($1,'È disponibile?')", [id]);
    await assert.rejects(pg.query("select public.send_message($1,'https://example.test')", [id]), /link esterni/);
    await actAs(outsider);
    assert.deepEqual((await pg.query('select * from public.messages')).rows, []);
    await assert.rejects(pg.query("select public.send_message($1,'Messaggio di terzi')", [id]), /non disponibile/);
    await actAs(seller);
    await pg.query('insert into public.user_blocks(blocked_id) values ($1)', [buyer]);
    await pg.query("select public.edit_listing($1,'Vaso rivisto','Descrizione',1000,'Casa','Roma','sale')", [listing]);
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
    await pg.exec("select set_config('request.jwt.claim.aal','aal2',false)");
    await pg.query("select public.moderate_listing($1,true)", [listing]);
    const counts = (await pg.query('select public.market_admin_counts() as counts')).rows[0].counts;
    assert.equal(counts.active, 1);
    assert.equal(counts.users, 3);
    await actAs(seller);
    assert.equal((await pg.query('select number from public.founding_sellers')).rows[0].number, 1);
  } finally {
    await pg.close();
  }
});
