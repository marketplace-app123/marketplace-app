const [betaAddress, checkoutAddress] = process.argv.slice(2);

function origin(address) {
  const url = new URL(address);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
    throw new Error('Servono gli indirizzi HTTPS della beta e del backend, senza credenziali.');
  }
  return url.origin;
}

async function check(label, run) {
  try {
    await run();
    console.log(label + ' — OK');
  } catch {
    console.error(label + ' — verifica non riuscita');
    process.exitCode = 1;
  }
}

async function request(url, options = {}) {
  return fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(8000) });
}

async function expectStatus(response, expected) {
  if ((await response).status !== expected) throw new Error('Esito HTTP inatteso');
}

try {
  const beta = origin(betaAddress);
  const api = origin(checkoutAddress);
  await Promise.all([
    ...['return', 'cancel'].map(payment => check('Beta web — ' + payment, async () => {
      const response = await request(beta + '/?payment=' + payment);
      if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
        throw new Error('Pagina beta non disponibile');
      }
      const html = await response.text();
      const entry = html.match(/<script\b[^>]*\bsrc=["'](\/_expo\/static\/js\/web\/[^"'/?#]+\.js)["']/i)?.[1];
      if (!entry) throw new Error('Bundle Expo assente dalla pagina beta');
      const bundle = await request(beta + entry);
      await bundle.body?.cancel();
      if (!bundle.ok || !bundle.headers.get('content-type')?.match(/(?:javascript|ecmascript)/i)) {
        throw new Error('Bundle Expo non disponibile');
      }
    })),
    check('Processo checkout', () => expectStatus(request(api + '/health'), 200)),
    check('Database sandbox', () => expectStatus(request(api + '/ready'), 200)),
    check('Collegamento browser al checkout', async () => {
      const response = await request(api + '/checkout', {
        method: 'OPTIONS',
        headers: {
          Origin: beta,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'authorization,content-type',
        },
      });
      if (response.status !== 204 || response.headers.get('access-control-allow-origin') !== beta) {
        throw new Error('Origine beta non autorizzata');
      }
    }),
    check('Checkout protetto', () => expectStatus(request(api + '/checkout', {
      method: 'POST', headers: { Origin: beta },
    }), 401)),
    check('Webhook rifiuta notifiche senza firma', () => expectStatus(request(api + '/webhook', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }), 400)),
  ]);
} catch {
  console.error('Uso: node scripts/check-market-staging.mjs https://BETA https://BACKEND');
  process.exitCode = 1;
}
