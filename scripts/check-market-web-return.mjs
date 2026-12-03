const { chromium } = await import(process.env.MARKET_PLAYWRIGHT_MODULE);
const browser = await chromium.launch({ executablePath: process.env.MARKET_CHROMIUM });
const directory = process.argv[2] ?? './dist';
const origin = 'http://127.0.0.1:39122';

try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/rest/v1/listings') return route.fulfill({ json: [] });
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
} finally {
  await browser.close();
}
