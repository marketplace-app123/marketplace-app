/** Server-only handler. No user-supplied target IDs or service secrets in the app. */
const authOptions = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
  'access-control-allow-methods': 'POST, OPTIONS',
  'cache-control': 'no-store',
};
const respond = (status, body) => Response.json(body, { status, headers });
const queued = () => respond(202, { status: 'processing' });
const manual = () => respond(202, { status: 'manual_review' });

function verifiedAal(token) {
  // Called only AFTER Auth has verified the same token; we never trust an
  // unverified payload to identify the user or authorize deletion.
  try {
    const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(encoded + '='.repeat((4 - encoded.length % 4) % 4))).aal;
  } catch { return undefined; }
}

export function createSelfDeletionHandler({ createClient, url, publishableKey, serviceKey }) {
  if (!url || !publishableKey || !serviceKey) throw new Error('Deletion service configuration unavailable');
  const publicClient = () => createClient(url, publishableKey, { auth: authOptions });
  const serviceClient = () => createClient(url, serviceKey, { auth: authOptions });
  return async request => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return respond(405, { error: 'method_not_allowed' });
    const bearer = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') || '');
    if (!bearer || bearer[1].length > 16000) return respond(401, { error: 'authentication_required' });
    if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
      return respond(400, { error: 'invalid_request' });
    }
    let payload;
    try {
      if (Number(request.headers.get('content-length')) > 4096) throw new Error();
      const raw = await request.text();
      if (raw.length > 4096) throw new Error();
      payload = JSON.parse(raw);
      if (!payload || Object.keys(payload).sort().join(',') !== 'confirm,password' ||
          payload.confirm !== 'ELIMINA' || typeof payload.password !== 'string' ||
          payload.password.length < 1 || payload.password.length > 1024) throw new Error();
    } catch { return respond(400, { error: 'invalid_request' }); }

    const verifier = publicClient();
    let user;
    try {
      const current = await verifier.auth.getUser(bearer[1]);
      if (current.error || !current.data.user?.id || !current.data.user.email || !current.data.user.email_confirmed_at) {
        return respond(401, { error: 'authentication_required' });
      }
      user = current.data.user;
      if (user.factors?.some(factor => factor.status === 'verified') && verifiedAal(bearer[1]) !== 'aal2') {
        return respond(403, { error: 'strong_authentication_required' });
      }
      const confirmation = await verifier.auth.signInWithPassword({ email: user.email, password: payload.password });
      // Drop the input reference and revoke only the newly created session.
      payload = null;
      if (confirmation.error || confirmation.data.user?.id !== user.id || !confirmation.data.session) {
        return respond(403, { error: 'confirmation_failed' });
      }
      const revoked = await verifier.auth.signOut({ scope: 'local' });
      if (revoked.error) return respond(503, { error: 'temporary_unavailable' });
    } catch { return respond(503, { error: 'temporary_unavailable' }); }
    // A verified, freshly password-confirmed, self-owned user ID is the only
    // target. Admin privileges never enter the client and no input is logged.
    const service = serviceClient();
    let started = false;
    try {
      const prepared = await service.rpc('market_prepare_self_deletion', { user_uuid: user.id });
      if (prepared.error) return respond(503, { error: 'temporary_unavailable' });
      if (prepared.data?.status === 'manual_review') return manual();
      if (prepared.data?.status !== 'processing' || !Array.isArray(prepared.data.photos)) {
        return respond(503, { error: 'temporary_unavailable' });
      }
      started = true;
      // The service-only SQL supplies exact object names belonging to this user.
      // Refuse malformed/overlarge manifests, never accept paths from the client.
      const photoPaths = prepared.data.photos;
      if (photoPaths.length > 500 || !photoPaths.every(path =>
          typeof path === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\/[1-6]$/i.test(path))) return queued();
      for (let index = 0; index < photoPaths.length; index += 50) {
        const removal = await service.storage.from('listing-photos').remove(photoPaths.slice(index, index + 50));
        if (removal.error) return queued();
      }
      const finished = await service.rpc('market_finish_self_deletion', { user_uuid: user.id });
      if (finished.error) return queued();
      if (finished.data?.status === 'manual_review') return manual();
      if (finished.data?.status !== 'ready') return queued();
      const deleted = await service.auth.admin.deleteUser(user.id, false);
      if (deleted.error) return queued();
      // Auth confirms hard deletion (with cascades). No success before that.
      return respond(200, { status: 'deleted' });
    } catch {
      return started ? queued() : respond(503, { error: 'temporary_unavailable' });
    }
  };
}
