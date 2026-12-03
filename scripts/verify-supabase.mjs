import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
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

await data(operator.from('listings').update({ status:'active' }).eq('id',listing.id));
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
console.log('Supabase locale: accesso, Storage privato, moderazione, preferiti, chat e offerte verificati.');
