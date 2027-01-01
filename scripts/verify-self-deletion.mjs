import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';
import { createSelfDeletionHandler } from '../backend/privacy/self-deletion.mjs';

const env = parseEnv(execFileSync(process.env.MARKET_SUPABASE_CLI || 'supabase', ['status','-o','env'], {
  cwd: process.env.MARKET_LOCAL_PROJECT_DIR, encoding:'utf8', stdio:['ignore','pipe','ignore'],
}));
const url = new URL(env.API_URL);
if (!['127.0.0.1','localhost'].includes(url.hostname)) throw new Error('Collaudo consentito esclusivamente sullo stack locale.');
const publishableKey = env.ANON_KEY || env.PUBLISHABLE_KEY;
const serviceKey = env.SERVICE_ROLE_KEY || env.SECRET_KEY;
const opts = { auth: { persistSession:false,autoRefreshToken:false,detectSessionInUrl:false } };
const service = createClient(url.href, serviceKey, opts);
const publicClient = () => createClient(url.href, publishableKey, opts);
const handler = createSelfDeletionHandler({ createClient, url:url.href, publishableKey, serviceKey });
async function value(operation) {
  const { data,error } = await operation;
  if (error) throw new Error(error.message);
  return data;
}
async function account(label, profile=true) {
  const email = label + '-' + randomUUID() + '@example.test';
  const password = randomUUID() + 'Aa1!';
  await value(service.auth.admin.createUser({ email,password,email_confirm:true }));
  const db = publicClient();
  const {user,session} = await value(db.auth.signInWithPassword({email,password}));
  if(profile) await value(db.from('profiles').insert({id:user.id,display_name:label}));
  return {db,id:user.id,password,session,email};
}
async function invoke(user, body, h=handler) {
  return h(new Request('http://localhost/market-self-deletion', {
    method:'POST', headers:{ 'content-type':'application/json', ...(user ? {authorization:'Bearer '+user.session.access_token} : {}) },
    body:JSON.stringify(body),
  }));
}
const photo=await readFile(new URL('../assets/market-brand.png',import.meta.url));
const seller=await account('deletion-synthetic');
const peer=await account('deletion-peer-synthetic');
const noProfile=await account('deletion-no-profile-synthetic',false);
const eligible=await value(seller.db.from('listings').insert({
  seller_id:seller.id,title:'Foto sintetica eliminazione',description:'Collaudo isolato',
  city:'Codevilla',category:'Casa',price_cents:1000,
}).select('id').single());
const unaffected=await value(peer.db.from('listings').insert({
  seller_id:peer.id,title:'Annuncio che deve rimanere',description:'Collaudo isolato',
  city:'Codevilla',category:'Casa',price_cents:1000,
}).select('id').single());
await value(seller.db.storage.from('listing-photos').upload(eligible.id+'/1',photo,{contentType:'image/png'}));
await value(peer.db.storage.from('listing-photos').upload(unaffected.id+'/1',photo,{contentType:'image/png'}));
const untouchedRequest=await value(peer.db.rpc('request_market_privacy',{request_kind:'deletion'}));
assert.equal((await invoke(null,{confirm:'ELIMINA',password:seller.password})).status,401);
assert.equal((await invoke(seller,{confirm:'ELIMINA',password:'incorrect-password'})).status,403);
assert.equal((await invoke(seller,{confirm:'ELIMINA',password:seller.password,user_uuid:peer.id})).status,400);
assert.ok((await publicClient().rpc('market_prepare_self_deletion',{user_uuid:seller.id})).error);
assert.ok((await seller.db.rpc('market_prepare_self_deletion',{user_uuid:peer.id})).error);
assert.ok((await seller.db.rpc('market_finish_self_deletion',{user_uuid:seller.id})).error);
assert.equal((await value(service.from('profiles').select('id').eq('id',seller.id))).length,1);
assert.deepEqual(await value(service.from('market_self_deletion_jobs').select('user_id').eq('user_id',seller.id)),[]);

// A storage failure must leave the account in a truthful processing state,
// never report deletion. Retry using the same account and correct confirmation.
const brokenHandler=createSelfDeletionHandler({
  url:url.href,publishableKey,serviceKey,createClient:(u,k,o)=>{
    const client=createClient(u,k,o);
    if(k===serviceKey) return {rpc:client.rpc.bind(client),auth:client.auth,
      storage:{from:()=>({remove:async()=>({data:null,error:{message:'simulated outage'}})})}};
    return client;
  },
});
let response=await invoke(seller,{confirm:'ELIMINA',password:seller.password},brokenHandler);
assert.equal(response.status,202);
assert.equal((await response.json()).status,'processing');
assert.equal((await value(service.from('market_self_deletion_jobs').select('phase').eq('user_id',seller.id).single())).phase,'processing');
assert.equal((await value(service.from('profiles').select('id').eq('id',seller.id))).length,1);
assert.ok((await seller.db.storage.from('listing-photos').upload(eligible.id+'/2',photo,{contentType:'image/png'})).error);

response=await invoke(seller,{confirm:'ELIMINA',password:seller.password});
assert.equal(response.status,200);
assert.deepEqual(await response.json(),{status:'deleted'});
assert.ok((await service.auth.admin.getUserById(seller.id)).error);
assert.deepEqual(await value(service.from('profiles').select('id').eq('id',seller.id)),[]);
assert.deepEqual(await value(service.from('listings').select('id').eq('id',eligible.id)),[]);
assert.deepEqual(await value(service.storage.from('listing-photos').list(eligible.id)),[]);
assert.deepEqual(await value(service.from('market_self_deletion_jobs').select('user_id').eq('user_id',seller.id)),[]);
assert.ok((await seller.db.from('profiles').insert({id:seller.id,display_name:'Not allowed'})).error);
assert.equal((await value(service.from('listings').select('id').eq('id',unaffected.id).single())).id,unaffected.id);
assert.equal((await value(service.storage.from('listing-photos').list(unaffected.id))).length,1);
assert.equal((await value(service.from('privacy_requests').select('state').eq('id',untouchedRequest).single())).state,'open');
console.log('Account deletion: password verification, cross-user isolation, RPC permissions, storage failure/retry, Auth deletion and stale session protection verified on synthetic users.');

// A confirmed user with a shared conversation is queued for review,
// and the unrelated user's content and request remain intact.
const third=await account('deletion-review-synthetic');
const conversation=await value(service.from('conversations').insert({
  buyer_id:third.id,seller_id:peer.id,listing_id:unaffected.id,
}).select('id').single());
response=await invoke(third,{confirm:'ELIMINA',password:third.password});
assert.equal(response.status,202);
assert.equal((await response.json()).status,'manual_review');
assert.equal((await value(service.from('conversations').select('id').eq('id',conversation.id).single())).id,conversation.id);
assert.equal((await value(service.from('privacy_requests').select('state').eq('requester_id',third.id).eq('kind','deletion').single())).state,'open');
assert.equal((await value(service.from('profiles').select('id').eq('id',third.id).single())).id,third.id);
assert.deepEqual(await value(service.from('market_self_deletion_jobs').select('user_id').eq('user_id',third.id)),[]);
console.log('Account deletion: protected shared data routed to review without destructive changes.');

response=await invoke(noProfile,{confirm:'ELIMINA',password:noProfile.password});
assert.equal(response.status,200);
assert.equal((await response.json()).status,'deleted');
assert.ok((await service.auth.admin.getUserById(noProfile.id)).error);
console.log('Account deletion: verified that an account with no completed profile can also be permanently deleted.');
