import React, { useEffect, useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { db, result } from './supabase';
import { privacyKinds, privacyStates } from './PrivacyRequests';
import { parsePrice } from './market-rules.mjs';

const labels = {
  featured: 'Annuncio in evidenza', week: 'Promozione di 7 giorni', social: 'Promozione social',
  video: 'Video promozionale', social_bundle: 'Pacchetto social', premium: 'Profilo premium',
};

function integer(value) {
  if (!/^\d+$/.test(String(value))) throw new Error('Inserisci un numero intero positivo o zero.');
  return Number(value);
}

const checkoutEndpoint = process.env.EXPO_PUBLIC_SANDBOX_CHECKOUT_URL;
const refundsAvailable = Boolean(checkoutEndpoint) && process.env.EXPO_PUBLIC_SANDBOX_REFUNDS_ENABLED === 'true';

function DisputeResolution({ item, Button, Field, styles: s, run, busy, onUpdate }) {
  const [reason, setReason] = useState('');
  const [confirmRefund, setConfirmRefund] = useState(false);
  const refunded = item.sandbox_orders?.state === 'refunded';
  const requested = Boolean(item.refund_requested_at);
  const retryAvailable = requested && Date.now() - Date.parse(item.refund_requested_at) < 23 * 3600000;

  async function refund() {
    const { session } = await result(db.auth.getSession());
    if (!session) throw new Error('Accedi per continuare.');
    try {
      const response = await fetch(new URL('/refund', checkoutEndpoint).href, {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderId: item.order_id }),
      });
      const outcome = await response.json();
      if (!response.ok) throw new Error(outcome.error || 'Rimborso sandbox non disponibile.');
    } finally {
      setConfirmRefund(false);
      await onUpdate();
    }
  }

  return <View style={s.card}>
    <Text>{item.reason}</Text>
    <Text selectable>Ordine {item.order_id}</Text>
    <Text>{new Date(item.created_at).toLocaleDateString('it-IT')}</Text>
    {item.outcome ? <Text>{item.outcome === 'refunded' ? 'Rimborso confermato' : 'Contestazione respinta'} · {item.outcome_reason}</Text>
      : <>
        {requested && !refunded && <Text>
          {retryAvailable ? 'Richiesta inviata o in attesa di verifica da Stripe.' : 'Verifica l’esito in Stripe prima di procedere.'}
        </Text>}
        {(refunded || !requested) && <>
          <Field label="Motivazione dell’esito" value={reason} onChangeText={setReason} multiline
            maxLength={1000} editable={!busy} />
          <Button quiet label={refunded ? 'Registra rimborso confermato' : 'Respingi contestazione'}
            disabled={busy || reason.trim().length < 10} onPress={() => run(async () => {
              await result(db.rpc('resolve_sandbox_buyer_dispute', {
                order_uuid: item.order_id, next_outcome: refunded ? 'refunded' : 'dismissed', explanation: reason,
              }));
              await onUpdate();
            })} />
        </>}
        {refundsAvailable && !refunded && (!requested || retryAvailable) &&
          (confirmRefund ? <>
            <Text>Invia a Stripe una richiesta di rimborso integrale per questo ordine di prova.</Text>
            <Button quiet label="Annulla" disabled={busy} onPress={() => setConfirmRefund(false)} />
            <Button label="Conferma rimborso di prova" disabled={busy} onPress={() => run(refund)} />
          </> : <Button quiet label={requested ? 'Riprova la richiesta di rimborso' : 'Richiedi rimborso di prova'}
            disabled={busy} onPress={() => setConfirmRefund(true)} />)}
      </>}
  </View>;
}

function ReportReview({ item, Button, Field, styles: s, run, busy, onUpdate }) {
  const [reason, setReason] = useState('');
  async function review(nextState) {
    await result(db.rpc('review_market_report', {
      report_uuid: item.id, next_state: nextState,
      explanation: nextState === 'reviewing' ? null : reason,
    }));
    await onUpdate();
  }

  return <View style={s.card}>
    <Text>{item.reason}</Text>
    <Text selectable>{item.listing_id || item.reported_user_id}</Text>
    <Text>{new Date(item.created_at).toLocaleDateString('it-IT')}</Text>
    {item.review_state === 'open' ? <Button quiet label="Prendi in carico" disabled={busy}
      onPress={() => run(() => review('reviewing'))} /> : <>
      <Field label="Motivazione visibile a chi ha segnalato" value={reason} onChangeText={setReason}
        maxLength={1000} multiline editable={!busy} />
      {item.listing_id && <Button quiet label="Oscura annuncio e chiudi segnalazione"
        disabled={busy || reason.trim().length < 10} onPress={() => run(async () => {
          await result(db.rpc('remove_reported_listing', { report_uuid: item.id, explanation: reason }));
          await onUpdate();
        })} />}
      <Button quiet label="Registra intervento già eseguito" disabled={busy || reason.trim().length < 10}
        onPress={() => run(() => review('action_taken'))} />
      <Button quiet label="Archivia senza intervento" disabled={busy || reason.trim().length < 10}
        onPress={() => run(() => review('dismissed'))} />
    </>}
  </View>;
}

function AccountRestrictions({ Button, Field, styles: s, run, busy }) {
  const [user, setUser] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  async function change(restricted) {
    await result(db.rpc('set_market_account_restriction', {
      profile_uuid: user.trim(), restricted, explanation: reason,
    }));
    setMessage(restricted ? 'Profilo limitato.' : 'Restrizione rimossa.');
  }
  const disabled = busy || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(user.trim()) ||
    reason.trim().length < 10;
  return <View style={s.card}>
    <Text style={s.heading}>Restrizioni dei profili</Text>
    <Field label="ID profilo" value={user} onChangeText={value => { setUser(value); setMessage(''); }}
      autoCapitalize="none" maxLength={36} editable={!busy} />
    <Field label="Motivazione visibile al titolare del profilo" value={reason} onChangeText={setReason}
      maxLength={1000} multiline editable={!busy} />
    <Button quiet label="Limita profilo" disabled={disabled} onPress={() => run(() => change(true))} />
    <Button quiet label="Rimuovi restrizione" disabled={disabled} onPress={() => run(() => change(false))} />
    {message && <Text accessibilityLiveRegion="polite">{message}</Text>}
  </View>;
}

export default function AdminPanel({ Button, Field, styles: s, run, busy, onClose, photosFor }) {
  const [authorized, setAuthorized] = useState(false);
  const [enrollment, setEnrollment] = useState(null);
  const [code, setCode] = useState('');
  const [counts, setCounts] = useState(null);
  const [settings, setSettings] = useState(null);
  const [services, setServices] = useState([]);
  const [listings, setListings] = useState([]);
  const [reports, setReports] = useState([]);
  const [preview, setPreview] = useState(null);
  const [attendance, setAttendance] = useState({ seller: '', event: '', date: '' });
  const [attendanceNotice, setAttendanceNotice] = useState('');
  const [disputes, setDisputes] = useState([]);
  const [privacy, setPrivacy] = useState([]);

  async function load() {
    const allowed = await result(db.rpc('is_market_admin'));
    setAuthorized(allowed);
    if (!allowed) return;
    const [stats, policy, prices, queue, flags, privacyQueue, cases] = await Promise.all([
      result(db.rpc('market_admin_counts')),
      result(db.from('commercial_settings').select('*').single()),
      result(db.from('promotion_prices').select('*').order('code')),
      result(db.from('listings').select('*').eq('status', 'pending').order('created_at').limit(50)),
      result(db.from('reports').select('*').in('review_state', ['open','reviewing']).order('created_at').limit(50)),
      result(db.from('privacy_requests').select('*').in('state', ['open', 'processing']).order('created_at').limit(50)),
      result(db.from('sandbox_buyer_disputes').select('order_id,reason,created_at,outcome,outcome_reason,refund_requested_at,sandbox_orders(state)')
        .order('created_at', { ascending: false }).limit(50)),
    ]);
    setCounts(stats);
    setSettings(policy);
    setServices(prices);
    setListings(queue);
    setReports(flags);
    setPrivacy(privacyQueue);
    setDisputes(cases);
  }

  useEffect(() => { run(load); }, []);

  async function verify() {
    const factors = await result(db.auth.mfa.listFactors());
    const id = enrollment?.id || factors.totp[0]?.id;
    if (!id) throw new Error('Configura prima un’app di autenticazione.');
    await result(db.auth.mfa.challengeAndVerify({ factorId: id, code: code.trim() }));
    setCode('');
    setEnrollment(null);
    await load();
  }

  const field = (label, key) => <Field label={label} value={String(settings[key] ?? '')}
    onChangeText={value => setSettings(previous => ({ ...previous, [key]: value }))} />;

  return <>
    <Button quiet label="Torna al profilo" onPress={onClose} />
    <Text style={s.hero}>Amministrazione</Text>
    {!authorized ? <View style={s.card}>
      <Text>Per accedere, inserisci il codice della tua app di autenticazione.</Text>
      {!enrollment && <Button quiet disabled={busy} label="Configura l’autenticazione a due fattori"
        onPress={() => run(async () => {
          const factors = await result(db.auth.mfa.listFactors());
          if (factors.totp.length) throw new Error('Usa il codice del fattore già configurato.');
          const data = await result(db.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Eventi e Fiere Market' }));
          setEnrollment({ id: data.id, secret: data.totp.secret });
        })} />}
      {enrollment && <Text selectable>Chiave da inserire nell’app di autenticazione: {enrollment.secret}</Text>}
      <Field label="Codice di verifica" value={code} onChangeText={setCode} maxLength={6} keyboardType="number-pad" />
      <Button disabled={busy || !/^\d{6}$/.test(code)} label="Verifica codice" onPress={() => run(verify)} />
    </View> : <>
      {counts && <View style={s.card}>
        <Text style={s.heading}>Attività del marketplace</Text>
        <Text>Utenti registrati: {counts.users}</Text>
        <Text>Annunci attivi: {counts.active}</Text>
        <Text>Annunci in moderazione: {counts.pending}</Text>
        <Text>Segnalazioni ricevute: {counts.reports}</Text>
        <Button quiet disabled={busy} label="Aggiorna dati" onPress={() => run(load)} />
      </View>}
      <Text style={s.heading}>Moderazione</Text>
      {!listings.length && <Text>Nessun annuncio in attesa.</Text>}
      {listings.map(item => <View style={s.card} key={item.id}>
        <Text style={s.heading}>{item.title}</Text>
        <Text>{item.city} · {item.category}</Text>
        <Text>{item.description}</Text>
        <Button quiet disabled={busy} label="Mostra foto" onPress={() => run(async () => {
          setPreview({ id: item.id, urls: await photosFor(item.id) });
        })} />
        {preview?.id === item.id && (preview.urls.length ? <ScrollView horizontal>
          {preview.urls.map(url => <Image key={url} source={{ uri: url }} style={s.detailImage} />)}
        </ScrollView> : <Text>Nessuna foto allegata.</Text>)}
        <View style={s.row}>{[true, false].map(accepted => <Button key={String(accepted)} quiet={!accepted}
          disabled={busy} label={accepted ? 'Approva annuncio' : 'Respingi annuncio'} onPress={() => run(async () => {
            await result(db.rpc('moderate_listing', { listing_uuid: item.id, accepted }));
            setPreview(null);
            await load();
          })} />)}</View>
      </View>)}
      <Text style={s.heading}>Segnalazioni da esaminare</Text>
      {!reports.length && <Text>Nessuna segnalazione da esaminare.</Text>}
      {reports.map(report => <ReportReview key={report.id} item={report}
        Button={Button} Field={Field} styles={s} run={run} busy={busy} onUpdate={load} />)}
      <AccountRestrictions Button={Button} Field={Field} styles={s} run={run} busy={busy} />
      <Text style={s.heading}>Contestazioni degli acquisti di prova</Text>
      {!disputes.length && <Text>Nessuna contestazione ricevuta.</Text>}
      {disputes.map(item => <DisputeResolution key={item.order_id} item={item}
        Button={Button} Field={Field} styles={s} run={run} busy={busy} onUpdate={load} />)}
      <View style={s.card}>
        <Text style={s.heading}>Presenze degli espositori</Text>
        <Field label="ID profilo espositore" value={attendance.seller}
          onChangeText={seller => setAttendance({ ...attendance, seller })} autoCapitalize="none" />
        <Field label="Codice fiera" value={attendance.event}
          onChangeText={event => setAttendance({ ...attendance, event })} />
        <Field label="Data e ora della partecipazione, ISO 8601 con fuso orario" value={attendance.date}
          onChangeText={date => setAttendance({ ...attendance, date })} />
        <Button label="Verifica presenza" disabled={busy} onPress={() => run(async () => {
          const time = Date.parse(attendance.date.trim());
          if (!Number.isFinite(time) || time > Date.now() ||
              !/(?:Z|[+-]\d{2}:\d{2})$/i.test(attendance.date.trim())) throw new Error('Data di partecipazione non valida.');
          await result(db.rpc('confirm_exhibitor_attendance',{
            profile_uuid:attendance.seller.trim(),event_code:attendance.event.trim(),attendance_time:new Date(time).toISOString(),
          }));
          setAttendanceNotice('Presenza verificata.');
          setAttendance({ seller: '', event: '', date: '' });
        })} />
        {attendanceNotice ? <Text>{attendanceNotice}</Text> : null}
      </View>
      <Text style={s.heading}>Richieste privacy da evadere</Text>
      <Text>Registra l’esito dopo aver gestito la richiesta tramite il canale riservato.</Text>
      {!privacy.length && <Text>Nessuna richiesta da evadere.</Text>}
      {privacy.map(request => <View style={s.card} key={request.id}>
        <Text>{privacyKinds[request.kind]} · {privacyStates[request.state]}</Text>
        <Text selectable>ID profilo: {request.requester_id}</Text>
        <Text>{new Date(request.created_at).toLocaleDateString('it-IT')}</Text>
        {(request.state === 'open' ? [['processing', 'Prendi in carico']]
          : [['completed', 'Registra evasione'], ['rejected', 'Registra diniego']]
        ).map(([state, label]) => <Button key={state} quiet disabled={busy} label={label}
          onPress={() => run(async () => {
            await result(db.rpc('set_market_privacy_state', { request_uuid: request.id, next_state: state }));
            await load();
          })} />)}

      </View>)}
      {settings && <View style={s.card}>
        <Text style={s.heading}>Condizioni commerciali</Text>
        {field('Data di lancio, ISO 8601 con fuso orario', 'launched_at')}
        {field('Durata promozione di lancio, giorni', 'launch_days')}
        {field('Validità vantaggi espositori, giorni', 'exhibitor_days')}
        {field('Periodo di contestazione, ore', 'dispute_hours')}
        {field('Protezione acquisti, punti base', 'buyer_fee_basis_points')}
        {field('Protezione acquisti, quota fissa in centesimi', 'buyer_fee_fixed_cents')}
        <Button label="Salva condizioni" disabled={busy} onPress={() => run(async () => {
          const launch = String(settings.launched_at ?? '').trim();
          if (launch && (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(launch) || !Number.isFinite(Date.parse(launch)))) {
            throw new Error('Inserisci una data di lancio ISO 8601 con fuso orario.');
          }
          await result(db.rpc('update_commercial_settings', {
            launch_time: launch ? new Date(launch).toISOString() : null,
            free_days: integer(settings.launch_days), attendance_days: integer(settings.exhibitor_days),
            claim_hours: integer(settings.dispute_hours),
            protection_basis_points: integer(settings.buyer_fee_basis_points),
            protection_fixed_cents: integer(settings.buyer_fee_fixed_cents),
          }));
          await load();
        })} />
      </View>}
      <Text style={s.heading}>Listino promozionale</Text>
      {services.map(service => {
        const set = (key, value) => setServices(previous =>
          previous.map(item => item.code === service.code ? { ...item, [key]: value } : item));
        const serviceField = (label, key) => <Field label={label} value={String(service[key])}
          keyboardType="number-pad" onChangeText={value => set(key, value)} />;
        return <View style={s.card} key={service.code}>
          <Text style={s.heading}>{labels[service.code] || service.code}</Text>
          <Field label="Prezzo in euro" keyboardType="decimal-pad"
            value={service.price_euros ?? (service.price_cents / 100).toFixed(2)}
            onChangeText={value => set('price_euros', value)} />
          {serviceField('Durata in giorni', 'duration_days')}
          {serviceField('Quota di lancio', 'launch_quota')}
          {serviceField('Quota espositori', 'exhibitor_quota')}
          <Button quiet label={service.enabled ? 'Servizio attivo' : 'Servizio sospeso'}
            onPress={() => set('enabled', !service.enabled)} />
          <Button disabled={busy} label="Salva servizio" onPress={() => run(async () => {
            const amount = service.price_euros == null ? service.price_cents : parsePrice(service.price_euros);
            await result(db.rpc('update_promotion_price', {
              promotion_code: service.code, amount_cents: amount,
              valid_days: integer(service.duration_days), trial_quantity: integer(service.launch_quota),
              exhibitor_quantity: integer(service.exhibitor_quota), is_enabled: service.enabled,
            }));
          })} />
        </View>;
      })}
    </>}
  </>;
}
