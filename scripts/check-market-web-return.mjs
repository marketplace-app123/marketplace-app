import assert from 'node:assert/strict';

const { chromium } = await import(process.env.MARKET_PLAYWRIGHT_MODULE);
const browser = await chromium.launch({ executablePath: process.env.MARKET_CHROMIUM });
const directory = process.argv[2] ?? './dist';
const origin = 'http://127.0.0.1:39122';

try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  const buyerId = '00000000-0000-0000-0000-000000000001';
  const user = { id: buyerId, email: 'buyer@example.test', aud: 'authenticated' };
  let orderState = 'reserved';
  const originalCheckout = {
    listingId: '00000000-0000-0000-0000-000000000002',
    requestId: '00000000-0000-0000-0000-000000000003',
    fulfillment: 'tucano_fiere', pickupFairId: 'tucano-test', pickupDay: '2027-01-02',
  };
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/rest/v1/profiles') return route.fulfill({ json: [{ id: buyerId, display_name: 'Acquirente di prova' }] });
    if (url.pathname === '/auth/v1/user') return route.fulfill({ json: user });
    if (url.pathname === '/checkout') {
      return route.fulfill({ json: { id: 'cs_test_fixture', url: 'https://checkout.stripe.com/c/pay/cs_test_fixture' } });
    }
    if (url.pathname === '/rest/v1/sandbox_orders') {
      return route.fulfill({ json: [{
        id: 'test-order', buyer_id: buyerId, listing_title: 'Articolo di prova',
        state: orderState, total_cents: 175, fulfillment: originalCheckout.fulfillment,
        listing_id: originalCheckout.listingId, purchase_request_id: originalCheckout.requestId,
        pickup_fair_id: originalCheckout.pickupFairId, pickup_day: originalCheckout.pickupDay,
      }] });
    }
    if (url.pathname === '/rest/v1/listings') return route.fulfill({ json: [{
      id: originalCheckout.listingId, seller_id: 'test-seller', title: 'Annuncio spedizione', kind: 'sale', price_cents: 100,
    }] });
    if (url.pathname === '/shipping/pickup-points') return route.fulfill({ json: { data: [
      { id: '123', name: 'Punto Uno' }, { id: '456', name: 'Punto Due' },
    ] } });
    if (url.pathname === '/shipping/quotes') return route.fulfill({ json: { data: [
      { quoteId: 'test-quote', name: 'Corriere di prova', cents: 650 },
    ] } });
    if (url.pathname.startsWith('/storage/v1/')) return route.fulfill({ json: [] });
    if (url.pathname.startsWith('/rest/v1/')) return route.fulfill({ json: [] });
    const asset = url.pathname === '/' ? '/index.html' : url.pathname;
    return route.fulfill({ path: directory + asset });
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  for (const [outcome, message] of [
    ['return', 'lo stato dell’ordine si aggiorna'],
    ['cancel', 'Se hai annullato il pagamento'],
  ]) {
    await page.goto(origin + '/?payment=' + outcome);
    await page.getByText(message, { exact: false }).waitFor({ timeout: 5000 });
    if (new URL(page.url()).searchParams.has('payment')) throw new Error('Parametro di ritorno ancora presente');
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('Ritorno checkout ' + outcome + ' verificato');
  }
  await page.evaluate(user => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'test-access-token', refresh_token: 'test-refresh-token',
      expires_at: Math.floor(Date.now() / 1000) + 3600, user,
    }));
  }, user);
  await page.goto(origin + '/?payment=return');
  await page.getByText('In attesa di pagamento', { exact: false }).waitFor({ timeout: 5000 });
  // Keep the Stripe destination in the test browser without contacting Stripe.
  const context = page.context();
  await context.route('https://checkout.stripe.com/**', route => route.fulfill({ body: 'Checkout di prova' }));
  const checkoutRequest = page.waitForRequest(origin + '/checkout', { timeout: 5000 });
  const popup = page.waitForEvent('popup', { timeout: 5000 });
  await page.getByRole('button', { name: 'Riprendi pagamento di prova' }).click();
  assert.deepEqual((await checkoutRequest).postDataJSON(), originalCheckout);
  const resumedPage = await popup;
  await resumedPage.waitForURL('https://checkout.stripe.com/c/pay/cs_test_fixture');
  await resumedPage.close();
  orderState = 'paid';
  await page.getByText('Pagato in sandbox', { exact: false }).waitFor({ timeout: 10000 });
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Aggiornamento automatico dopo conferma del pagamento verificato');
  await page.getByRole('tab', {name:'Home'}).click();
  await page.getByRole('button', {name:/Annuncio spedizione/}).click();
  await page.getByRole('button', {name:'Spedizione', exact:true}).click();
  const cap = page.getByLabel('CAP di destinazione');
  const prepare = page.getByRole('button', {name:'Prepara riepilogo di prova'});
  const estimate = page.getByRole('button', {name:'Calcola stima'});
  await cap.fill('00144');
  const homeQuote = page.waitForRequest(origin + '/shipping/quotes', {timeout: 5000});
  await estimate.click();
  assert.deepEqual((await homeQuote).postDataJSON(), {listingId:originalCheckout.listingId, delivery:'home', toPostalCode:'00144'});
  await page.getByRole('button', {name:/Scegli Corriere di prova/}).click();
  assert.equal(await prepare.isEnabled(),true);
  await cap.fill('00145');
  assert.equal(await prepare.isEnabled(),false);
  await page.getByRole('button', {name:'Punto di ritiro',exact:true}).click();
  await page.getByRole('button', {name:'Cerca punti di ritiro'}).click();
  await page.getByRole('button', {name:'Punto Uno'}).click();
  const pickupQuote = page.waitForRequest(origin + '/shipping/quotes', {timeout: 5000});
  await estimate.click();
  assert.deepEqual((await pickupQuote).postDataJSON(), {listingId:originalCheckout.listingId, delivery:'pickup', toPostalCode:'00145', servicePointId:'123'});
  await page.getByRole('button', {name:/Scegli Corriere di prova/}).click();
  assert.equal(await prepare.isEnabled(),true);
  await page.getByRole('button', {name:'Punto Due'}).click();
  assert.equal(await prepare.isEnabled(),false);
  console.log('Preventivi ricalcolati dopo modifica di CAP o punto di ritiro');
} finally {
  await browser.close();
}
