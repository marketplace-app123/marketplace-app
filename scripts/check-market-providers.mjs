import { randomUUID } from 'node:crypto';
import { stripeSandbox } from '../backend/payments/stripe-sandbox.mjs';
import { sendcloud } from '../backend/shipping/sendcloud.mjs';

const settings = process.env;

async function checkStripe() {
  const key = settings.MARKET_STRIPE_TEST_KEY;
  if (!key) return 'credenziale mancante';
  if (!/^sk_test_[a-z0-9]+$/i.test(key)) throw new Error('test configuration');
  const stripe = stripeSandbox({
    key, returnOrigin: 'https://example.com',
    request: async (url, options) => {
      const response = await fetch(url, options);
      if (response.status === 400) {
        const { error } = await response.clone().json().catch(() => ({}));
        const message = error?.message ?? '';
        if (/transfer_group|Connect/i.test(message)) console.error('Stripe — verifica la configurazione Connect');
        else if (/payment.method/i.test(message)) console.error('Stripe — verifica i metodi di pagamento della sandbox');
        else if (/success_url|cancel_url/i.test(message)) console.error('Stripe — verifica gli URL di ritorno');
        else if (/integration_identifier/i.test(message)) console.error('Stripe — verifica identificatore di integrazione');
      }
      return response;
    },
  });
  const session = await stripe.createCheckout({
    id: randomUUID(), itemCents: 1000, shippingCents: 650, protectionCents: 120,
  });
  return 'sessione di test verificata, totale ' + session.quote.totalCents + ' centesimi';
}

async function checkSendcloud() {
  const apiKey = settings.MARKET_SENDCLOUD_API_KEY;
  const apiSecret = settings.MARKET_SENDCLOUD_API_SECRET;
  if (!apiKey || !apiSecret) return 'credenziali mancanti';
  const client = sendcloud({ apiKey, apiSecret });
  const rates = await client.rates({
    fromPostalCode: '27050', toPostalCode: '00144', delivery: 'home',
    packages: [{ weightGrams: 500, lengthCm: 20, widthCm: 15, heightCm: 8 }],
  });
  if (!rates.length) {
    process.exitCode = 1;
    return 'API raggiunta, nessuna tariffa EUR disponibile per il pacco di prova';
  }
  return rates.length + ' tariffe EUR per la tratta di prova';
}

const checks = [['Stripe', checkStripe], ['Sendcloud', checkSendcloud]]
  .filter(([name]) => process.argv[2] !== '--stripe-only' || name === 'Stripe');
const results = await Promise.allSettled(checks.map(([, check]) => check()));
for (const [index, outcome] of results.entries()) {
  const [name] = checks[index];
  if (outcome.status === 'fulfilled') {
    console.log(name + ' — ' + outcome.value);
    if (outcome.value.startsWith('credenzial')) process.exitCode = 1;
    continue;
  }
  const status = outcome.reason?.message?.match(/^(?:Stripe sandbox|Sendcloud) HTTP ([1-5]\d\d)$/)?.[1];
  console.error(name + ' — ' + (status ? 'HTTP ' + status : 'configurazione, rete o risposta non valida'));
  process.exitCode = 1;
}
