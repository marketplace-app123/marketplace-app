import { createClient } from '@supabase/supabase-js';

const url = process.env.MARKET_SUPABASE_URL;
const key = process.env.MARKET_SUPABASE_SERVICE_KEY;
if (process.env.MARKET_SHIPPING_QUOTE_PRUNE_ENABLED !== 'true' || !url || !key) {
  console.error('Pulizia non abilitata. Configurare il servizio di collaudo.');
  process.exitCode = 1;
} else {
  try {
    const client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data, error } = await client.rpc('prune_expired_sandbox_shipping_quotes')
      .abortSignal(AbortSignal.timeout(10000));
    if (error || !Number.isInteger(data)) throw new Error();
    console.log('Preventivi scaduti senza ordine rimossi: ' + data);
  } catch {
    console.error('Pulizia non riuscita.');
    process.exitCode = 1;
  }
}
