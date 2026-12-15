const channels = new Set(['facebook','instagram','tiktok','youtube']);
const identifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export const videoChannels = new Set(['tiktok','youtube']);

export function makePayload({ job, listing, consent, publicOrigin, imageOrigin, images, videoUrl, fairs = [], now = Date.now() }) {
  if (!channels.has(job.channel) || !identifier.test(job.id) || !identifier.test(listing.id) ||
      job.listing_id !== listing.id || listing.status !== 'active' || consent !== true ||
      listing.expires_at && (!Number.isFinite(Date.parse(listing.expires_at)) || Date.parse(listing.expires_at) <= now)) {
    throw new Error('Annuncio non idoneo alla promozione.');
  }
  if (!Array.isArray(images) || !images.length || images.length > 6) throw new Error('Immagini promozionali mancanti.');
  const source = new URL(imageOrigin);
  const album = images.map(image => {
    const url = new URL(image);
    if (url.protocol !== 'https:' || url.origin !== source.origin || url.username || url.password) {
      throw new Error('Origine delle immagini non autorizzata.');
    }
    return url.href;
  });
  const url = new URL('/', publicOrigin);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Origine del mercato non valida.');
  url.searchParams.set('annuncio', listing.id);
  let video;
  if (videoChannels.has(job.channel)) {
    video = new URL(videoUrl);
    if (video.protocol !== 'https:' || video.origin !== source.origin || video.username || video.password ||
        video.pathname !== '/storage/v1/object/sign/listing-promo-videos/' + job.id + '.mp4' ||
        !video.searchParams.get('token')) throw new Error('Video promozionale non autorizzato.');
  }
  const fairAddress = 'Strada Provinciale 1 n. 38, Codevilla (PV)';
  const schedule = fairs.map(({ name,day,hours,pickup }) => {
    const [year,month,date] = day.split('-');
    return [name, date + '/' + month + '/' + year, hours, pickup ? 'ritiro disponibile' : null].filter(Boolean).join(' · ');
  });
  return {
    idempotency_key: job.id, listing_id: listing.id, channel: job.channel, destination: url.href,
    title: listing.title, description: listing.description.slice(0,200),
    price_cents: listing.price_cents, currency: 'EUR', category: listing.category, images: album,
    ...(video && { video_url:video.href, test_mode:true }),
    ...(fairs.length && { presence: { venue:'Tucano Fiere', address:fairAddress, days:fairs, caption:['Tucano Fiere · ' + fairAddress, ...schedule].join('\n') } }),
  };
}

export function makeWebhook({ url: target, apiKey, enabled = false, request = fetch }) {
  const url = new URL(target);
  if (url.protocol !== 'https:' || !/^hook(?:\.[a-z]{2}\d+)?\.make\.com$/i.test(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.port || !/^\/[a-z\d]+$/i.test(url.pathname) ||
      !apiKey) throw new Error('Configurazione Make non valida.');

  return {
    async submit(context) {
      if (enabled !== true) throw new Error('Invio a Make disabilitato.');
      const payload = makePayload(context);
      const response = await request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-make-apikey':apiKey },
        body: JSON.stringify(payload),
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      });
      if (!response.ok) throw new Error('Webhook Make HTTP ' + response.status);
      return { status: 'accepted_by_webhook', reference: payload.idempotency_key };
    },
  };
}

export const editorialSeries = [
  { title: 'Le 10 occasioni del giorno', limit: 10, matches: () => true },
  { title: 'Tutto sotto i 10 euro', limit: 10, matches: item => item.price_cents < 1000 },
  { title: 'Tesori vintage', limit: 7, matches: item => item.category === 'Vintage' },
  { title: 'L’affare della settimana', limit: 1, matches: item => item.editorialPick === true },
  { title: 'Oggetti rari e introvabili', limit: 5, matches: item => item.editorialRarityConfirmed === true },
  { title: 'Svuota casa e guadagna', limit: 8, matches: item => item.category === 'Casa' || item.kind === 'lot' },
  { title: 'I migliori prodotti degli espositori', limit: 8, matches: item => item.verifiedExhibitor === true },
];

export function selectEditorial(series, listings, recent = [], now = Date.now()) {
  const excluded = new Set(recent);
  const perSeller = new Map();
  const used = new Set();
  const selected = [];
  const eligible = listings.filter(item => item.status === 'active' && item.socialConsent === true &&
    item.kind !== 'wanted' && !excluded.has(item.id) &&
    (!item.expires_at || Date.parse(item.expires_at) > now) && series.matches(item));
  while (selected.length < series.limit) {
    const categories = new Set(selected.map(item => item.category));
    const remaining = eligible.filter(item => !used.has(item.id)).sort((a,b) =>
      (perSeller.get(a.seller_id) || 0) - (perSeller.get(b.seller_id) || 0) ||
      Number(categories.has(a.category)) - Number(categories.has(b.category)));
    const next = remaining[0];
    if (!next) break;
    selected.push(next);
    used.add(next.id);
    perSeller.set(next.seller_id,(perSeller.get(next.seller_id) || 0) + 1);
  }
  return selected;
}
