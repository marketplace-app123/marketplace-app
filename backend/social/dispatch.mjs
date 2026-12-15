import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { makeWebhook, videoChannels } from './make.mjs';

const render = promisify(execFile);
const renderer = fileURLToPath(new URL('../../scripts/promo-video.mjs', import.meta.url));
const logo = fileURLToPath(new URL('../../assets/market-brand.png', import.meta.url));
const photoFormats = { 'image/jpeg':'jpg', 'image/png':'png', 'image/webp':'webp' };

async function data(query) {
  const { data: result, error } = await query;
  if (error) throw new Error(error.message);
  return result;
}

async function prepareVideo({ db, job, listing, images, imageOrigin, fairs }) {
  const directory = await mkdtemp(join(tmpdir(),'market-dispatch-'));
  try {
    const photos = [];
    for (const address of images) {
      const url = new URL(address);
      if (url.protocol !== 'https:' || url.origin !== new URL(imageOrigin).origin || url.username || url.password) {
        throw new Error('Origine delle immagini non autorizzata.');
      }
      const response = await fetch(url,{ redirect:'error', signal:AbortSignal.timeout(10000) });
      const format = photoFormats[response.headers.get('content-type')?.split(';')[0]];
      if (!response.ok || !format) throw new Error('Immagine promozionale non disponibile.');
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > 5242880) throw new Error('Immagine oltre il limite consentito.');
      const path = join(directory,photos.length + '.' + format);
      await writeFile(path,bytes);
      photos.push(path);
    }
    const manifest = join(directory,'manifest.json');
    const output = join(directory,'video.mp4');
    await writeFile(manifest,JSON.stringify({ status:listing.status, socialConsent:true, title:listing.title,
      priceCents:listing.price_cents, photos, logo, presence:{ days:fairs } }));
    await render(process.execPath,[renderer,manifest,output],{ timeout:120000 });
    const storage = db.storage.from('listing-promo-videos');
    const object = job.id + '.mp4';
    await data(storage.upload(object,await readFile(output),{ contentType:'video/mp4', upsert:true }));
    return (await data(storage.createSignedUrl(object,3600))).signedUrl;
  } finally {
    await rm(directory,{ recursive:true, force:true });
  }
}

export async function dispatchSocialJob({ db, webhook, channel, publicOrigin, imageOrigin, createVideo = prepareVideo }) {
  const [job] = await data(db.rpc('claim_social_job',{ network:channel }));
  if (!job) return { state:'empty' };
  const finish = next_state => data(db.rpc('finish_social_submission',{ job_uuid:job.id,next_state }));
  try {
    const bucket = db.storage.from('listing-photos');
    const files = await data(bucket.list(job.listing_id,{ limit:6 }));
    const paths = files.filter(file => file.id).map(file => job.listing_id + '/' + file.name);
    const signed = paths.length ? await data(bucket.createSignedUrls(paths,900)) : [];
    const images = signed.filter(item => !item.error && item.signedUrl).map(item => item.signedUrl);
    const [listing, consent, fairs] = await Promise.all([
      data(db.from('listings').select('id,status,title,description,price_cents,category,updated_at').eq('id',job.listing_id).maybeSingle()),
      data(db.from('listing_social_consents').select('listing_id').eq('listing_id',job.listing_id).maybeSingle()),
      data(db.from('listing_fair_days').select('day,pickup,tucano_fair_days!inner(name,hours,current)')
        .eq('listing_id',job.listing_id).eq('tucano_fair_days.current',true)
        .gte('day',new Intl.DateTimeFormat('sv-SE',{ timeZone:'Europe/Rome' }).format(new Date())).order('day')),
    ]);
    if (listing?.status !== 'active' || !consent || !images.length) {
      await finish('cancelled');
      return { id:job.id,state:'cancelled' };
    }
    const dates = fairs.map(row => ({
      name:row.tucano_fair_days.name,day:row.day,hours:row.tucano_fair_days.hours,pickup:row.pickup,
    }));
    const videoUrl = videoChannels.has(channel)
      ? await createVideo({ db,job,listing,images,imageOrigin,fairs:dates }) : undefined;
    if (videoUrl) {
      const [current, stillConsenting] = await Promise.all([
        data(db.from('listings').select('status,updated_at').eq('id',job.listing_id).maybeSingle()),
        data(db.from('listing_social_consents').select('listing_id').eq('listing_id',job.listing_id).maybeSingle()),
      ]);
      if (current?.status !== 'active' || current.updated_at !== listing.updated_at || !stillConsenting) {
        await finish('cancelled');
        return { id:job.id,state:'cancelled' };
      }
    }
    await webhook.submit({ job,listing,consent:true,publicOrigin,imageOrigin,images,videoUrl,fairs:dates });
  } catch {
    await finish('failed');
    return { id:job.id,state:'failed' };
  }
  await finish('submitted');
  return { id:job.id,state:'submitted' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const channel = process.argv[2];
  const env = process.env;
  if (env.MARKET_MAKE_ENABLED !== 'true' || !['facebook','instagram','tiktok','youtube'].includes(channel)) {
    throw new Error('Invio a Make disabilitato o canale non valido.');
  }
  const webhook = makeWebhook({
    url:env.MARKET_MAKE_WEBHOOK_URL,
    apiKey:env.MARKET_MAKE_WEBHOOK_API_KEY || env.MARKET_MAKE_API_KEY,
    enabled:true,
  });
  const imageOrigin = new URL(env.MARKET_SUPABASE_URL).origin;
  const publicOrigin = new URL(env.MARKET_PUBLIC_ORIGIN).origin;
  if (!imageOrigin.startsWith('https://') || !publicOrigin.startsWith('https://')) {
    throw new Error('Servono origini HTTPS per marketplace e immagini.');
  }
  const { createClient } = await import('@supabase/supabase-js');
  const db = createClient(imageOrigin,env.MARKET_SUPABASE_SERVICE_KEY,{
    auth:{ persistSession:false,autoRefreshToken:false,detectSessionInUrl:false },
  });
  const limit = process.argv[3] === '--drain' ? 20 : 1;
  for (let count = 0; count < limit; count += 1) {
    const result = await dispatchSocialJob({ db,webhook,channel,publicOrigin,imageOrigin });
    console.log('Esito coda social: ' + result.state);
    if (result.state === 'empty') break;
    if (result.state === 'failed') {
      process.exitCode = 1;
      break;
    }
  }
}
