import { createClient } from 'npm:@supabase/supabase-js@2.100.0';
import { createSelfDeletionHandler } from './self-deletion.mjs';

function key(jsonVariable: string, legacyVariable: string) {
  const values = Deno.env.get(jsonVariable);
  if (values) {
    const parsed = JSON.parse(values);
    if (typeof parsed.default === 'string') return parsed.default;
  }
  return Deno.env.get(legacyVariable);
}

Deno.serve(createSelfDeletionHandler({
  createClient,
  url: Deno.env.get('SUPABASE_URL'),
  publishableKey: key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'),
  serviceKey: key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'),
}));
