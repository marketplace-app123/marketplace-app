import { pathToFileURL } from 'node:url';
import { makeWebhook } from './make.mjs';

async function data(query) {
  const { data: result, error } = await query;
  if (error) throw new Error(error.message);
  return result;
}

export async function dispatchSocialJob({ db, webhook, channel, publicOrigin, imageOrigin }) {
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
      data(db.from('listings').select('id,status,title,description,price_cents,category,expires_at').eq('id',job.listing_id).maybeSingle()),
      data(db.from('listing_social_consents').select('listing_id').eq('listing_id',job.listing_id).maybeSingle()),
      data(db.from('listing_fair_days').select('day,pickup,tucano_fair_days!inner(name,hours,current)')
        .eq('listing_id',job.listing_id).eq('tucano_fair_days.current',true)
        .gte('day',new Intl.DateTimeFormat('sv-SE',{ timeZone:'Europe/Rome' }).format(new Date())).order('day')),
    ]);
    if (listing?.status !== 'active' || !consent || !images.length) {
      await finish('cancelled');
      return { id:job.id,state:'cancelled' };
    }
    await webhook.submit({ job,listing,consent:true,publicOrigin,imageOrigin,images, fairs:fairs.map(row => ({
      name:row.tucano_fair_days.name,day:row.day,hours:row.tucano_fair_days.hours,pickup:row.pickup,
    })) });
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
  const result = await dispatchSocialJob({ db,webhook,channel,publicOrigin,imageOrigin });
  console.log('Esito coda social: ' + result.state);
  if (result.state === 'failed') process.exitCode = 1;
}
