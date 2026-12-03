import { readFile } from 'node:fs/promises';
import { createClient } from '@supabase/supabase-js';

const url = process.env.MARKET_SUPABASE_URL;
const key = process.env.MARKET_SUPABASE_SERVICE_KEY;
if (!url || !key || process.env.MARKET_FAIR_SYNC_ENABLED !== 'true') {
  throw new Error('Sincronizzazione del database di collaudo non configurata.');
}
const { events } = JSON.parse(await readFile(new URL('../data/official-fairs.json', import.meta.url), 'utf8'));
const client = createClient(url, key, { auth: { persistSession:false, autoRefreshToken:false, detectSessionInUrl:false } });
const { error } = await client.rpc('refresh_tucano_calendar', { calendar:events });
if (error) throw new Error(error.message);
console.log('Calendario di collaudo sincronizzato.');
