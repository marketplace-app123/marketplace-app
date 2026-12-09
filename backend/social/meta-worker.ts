import { Image } from 'npm:imagescript@4.3.0';
import { createClient } from 'npm:@supabase/supabase-js@2.100.0';

const channels = ['facebook', 'instagram'] as const;
const publicOrigin = 'https://eventi-e-fiere-market-anteprima.vero1984vero18.chatgpt.site';
const base = Deno.env.get('SUPABASE_URL')!;
const db = createClient(base, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

function unwrap<T>(result: { data: T; error: unknown }): T {
  if (result.error) throw new Error('database_request_failed');
  return result.data;
}

async function normalizeInstagramImage(source: Blob) {
  const decoded = await Image.decode(await source.arrayBuffer());
  const scale = Math.min(1080 / decoded.width, 1080 / decoded.height);
  decoded.resize({ width: Math.max(1, Math.round(decoded.width * scale)),
    height: Math.max(1, Math.round(decoded.height * scale)) });
  const canvas = new Image(1080,1080);
  canvas.fill(0xffffffff);
  canvas.composite(decoded, {
    x:Math.floor((1080 - decoded.width) / 2),
    y:Math.floor((1080 - decoded.height) / 2),
  });
  return canvas.encodeJPEG({ quality:85 });
}

async function prepareInstagramImage(source: Blob, jobId: string) {
  const images = db.storage.from('listing-meta-photos');
  const path = jobId + '.jpg';
  unwrap(await images.upload(path, await normalizeInstagramImage(source), { contentType:'image/jpeg',upsert:true }));
  return unwrap(await images.createSignedUrl(path,1800)).signedUrl;
}

async function publish(channel: typeof channels[number], hook: URL, apiKey: string) {
  const [job] = unwrap(await db.rpc('claim_social_job', { network: channel }));
  if (!job) return { channel, state: 'empty' };

  const eligibility = async () => unwrap(await db.from('listings')
    .select('id,title,description,price_cents,updated_at,listing_social_consents!inner(listing_id)')
    .eq('id', job.listing_id).eq('status', 'active').neq('kind', 'wanted').maybeSingle());
  const finish = async (state: string) => unwrap(await db.rpc('finish_social_submission', {
    job_uuid:job.id, next_state:state,
  }));

  let attempted = false;
  try {
    const listing = await eligibility();
    if (!listing) {
      await finish('cancelled');
      return { channel, state:'cancelled' };
    }
    const bucket = db.storage.from('listing-photos');
    const files = unwrap(await bucket.list(listing.id, { limit:6, sortBy:{ column:'name',order:'asc' } }));
    const first = files.find(file => file.id);
    if (!first) {
      await finish('cancelled');
      return { channel, state:'cancelled' };
    }
    const photoPath = listing.id + '/' + first.name;
    const image = channel === 'instagram'
      ? await prepareInstagramImage(unwrap(await bucket.download(photoPath)),job.id)
      : unwrap(await bucket.createSignedUrl(photoPath,1800)).signedUrl;
    const destination = new URL('/', publicOrigin);
    destination.searchParams.set('annuncio', listing.id);
    const current = await eligibility();
    if (!current || current.updated_at !== listing.updated_at) {
      await finish('cancelled');
      return { channel, state:'cancelled' };
    }
    attempted = true;
    const response = await fetch(hook, {
      method:'POST', headers:{ 'content-type':'application/json', 'x-make-apikey':apiKey },
      redirect:'error', signal:AbortSignal.timeout(45000),
      body:JSON.stringify({
        channel, publish_mode:'live', idempotency_key:job.id, listing_id:listing.id,
        title:listing.title, description:listing.description.slice(0,200), price_cents:listing.price_cents,
        destination:destination.href, images:[image],
      }),
    });
    if (!response.ok) return { channel, state:'requires_verification', webhook_status:response.status };
    const receipt = await response.json();
    if (receipt.channel !== channel || receipt.job !== job.id || typeof receipt.post_id !== 'string' ||
      !/^[0-9]+(_[0-9]+)?$/.test(receipt.post_id)) throw new Error('invalid_receipt');
    unwrap(await db.rpc('record_meta_publication', { job_uuid:job.id, post_reference:receipt.post_id }));
    if (channel === 'instagram') await db.storage.from('listing-meta-photos').remove([job.id + '.jpg']);
    return { channel, state:'posted', post_id:receipt.post_id };
  } catch {
    // When delivery is uncertain, keep the claim and reconcile before repeating a public write.
    if (!attempted) await finish('failed');
    return { channel, state:attempted ? 'requires_verification' : 'failed' };
  }
}

Deno.serve(async request => {
  if (request.method !== 'POST') return Response.json({ error:'method_not_allowed' }, { status:405 });
  const token = request.headers.get('x-market-scheduler');
  if (!token || !/^[a-f0-9-]{72}$/.test(token) ||
    !unwrap(await db.rpc('verify_meta_scheduler', { token }))) {
    return Response.json({ error:'not_authorized' }, { status:403 });
  }
  const options = await request.json();
  if (options?.check_image === true) {
    const source = new Image(400,800).fill(0x446688ff);
    for (const fixture of [await source.encodePNG(), await source.encodeWebP()]) {
      const converted = await normalizeInstagramImage(new Blob([new Uint8Array(fixture)]));
      const image = await Image.decode(converted);
      if (converted[0] !== 255 || converted[1] !== 216 || image.width !== 1080 || image.height !== 1080) {
        return Response.json({ error:'image_check_failed' }, { status:500 });
      }
    }
    return Response.json({ jpeg:true, converted:['png','webp'], width:1080,height:1080 });
  }
  const address = Deno.env.get('MARKET_MAKE_WEBHOOK_URL');
  const apiKey = Deno.env.get('MARKET_MAKE_WEBHOOK_API_KEY');
  if (!address || !/^https:\/\/hook\.eu1\.make\.com\/[a-z\d]+$/i.test(address) || !apiKey) {
    return Response.json({ error:'missing_server_configuration' }, { status:503 });
  }
  const results = await Promise.all(channels.map(channel => publish(channel,new URL(address),apiKey)));
  return Response.json({ results });
});
