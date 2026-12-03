import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { db, result } from './supabase';

export const privacyKinds = { export: 'Esportazione dati', deletion: 'Eliminazione account' };
export const privacyStates = {
  open: 'Ricevuta', processing: 'In lavorazione', completed: 'Completata', rejected: 'Respinta',
};

async function readRequests(user) {
  return result(db.from('privacy_requests').select('id,kind,state,created_at')
    .eq('requester_id', user).order('created_at', { ascending: false }).limit(10));
}

export default function PrivacyRequests({ user, Button, styles: s, run, busy, setNotice }) {
  const [requests, setRequests] = useState(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    let active = true;
    readRequests(user).then(rows => { if (active) setRequests(rows); }).catch(() => {});
    return () => { active = false; };
  }, [user]);

  async function submit(kind) {
    await result(db.rpc('request_market_privacy', { request_kind: kind }));
    setConfirm(false);
    setNotice('Richiesta registrata. Puoi seguirne lo stato qui.');
    setRequests(await readRequests(user));
  }

  return <View style={s.card}>
    <Text style={s.heading}>Dati personali</Text>
    <Button quiet disabled={busy} label="Richiedi l’esportazione dei dati" onPress={() => run(() => submit('export'))} />
    {!confirm && <Button quiet disabled={busy} label="Richiedi l’eliminazione dell’account" onPress={() => setConfirm(true)} />}
    {confirm && <>
      <Text>La richiesta sarà verificata prima di intervenire sul tuo account.</Text>
      <View style={s.row}>
        <Button quiet disabled={busy} label="Annulla" onPress={() => setConfirm(false)} />
        <Button disabled={busy} label="Conferma richiesta" onPress={() => run(() => submit('deletion'))} />
      </View>
    </>}
    {requests?.map(request => <Text key={request.id}>
      {privacyKinds[request.kind]} · {privacyStates[request.state]} · {new Date(request.created_at).toLocaleDateString('it-IT')}
    </Text>)}
    <Button quiet disabled={busy} label="Aggiorna richieste" onPress={() => run(async () => setRequests(await readRequests(user)))} />
  </View>;
}
