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

export default function PrivacyRequests({ user, Button, Field, styles: s, run, busy, setNotice, onDeleted }) {
  const [requests, setRequests] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmationWord, setConfirmationWord] = useState('');
  const [manualHelp, setManualHelp] = useState(false);
  useEffect(() => {
    let active = true;
    readRequests(user).then(rows => { if (active) setRequests(rows); }).catch(() => {});
    return () => { active = false; };
  }, [user]);

  function resetConfirmation() {
    setPassword('');
    setConfirmationWord('');
    setConfirm(false);
  }

  async function submit(kind) {
    await result(db.rpc('request_market_privacy', { request_kind: kind }));
    resetConfirmation();
    setNotice('Richiesta registrata. Puoi seguirne lo stato qui.');
    setRequests(await readRequests(user));
  }

  async function deleteAccount() {
    const confirmedPassword = password;
    // Do not keep the password in the input after the confirmation attempt.
    setPassword('');
    const { data, error } = await db.functions.invoke('market-self-deletion', {
      body: { confirm: confirmationWord, password: confirmedPassword },
    });
    if (error) {
      let code;
      try { code = (await error.context?.json())?.error; } catch {}
      if (code === 'confirmation_failed') {
        setNotice('Password non corretta o identità non verificata. Riprova.');
      } else if (code === 'authentication_required' || code === 'strong_authentication_required') {
        setNotice('Accedi di nuovo e completa la verifica della tua identità.');
      } else {
        setManualHelp(true);
        setNotice('Non è stato possibile confermare l’esito. Riprova oppure invia una richiesta di assistenza.');
      }
      return;
    }
    resetConfirmation();
    if (data?.status === 'deleted') {
      await onDeleted();
      return;
    }
    if (data?.status === 'manual_review') {
      setNotice('Richiesta ricevuta. Alcuni dati richiedono una verifica per obblighi di conservazione, sicurezza o contenuti condivisi. Puoi seguirne lo stato qui.');
    } else if (data?.status === 'processing') {
      setNotice('Eliminazione in lavorazione. Non è ancora completata; puoi riprovare per proseguire.');
    } else {
      setManualHelp(true);
      setNotice('Esito non confermato. Riprova oppure richiedi assistenza.');
    }
    setRequests(await readRequests(user));
  }

  return <View style={s.card}>
    <Text style={s.heading}>Dati personali</Text>
    <Button quiet disabled={busy} label="Richiedi l’esportazione dei dati" onPress={() => run(() => submit('export'))} />
    {!confirm && <Button quiet disabled={busy} label="Elimina il tuo account" onPress={() => {setManualHelp(false); setConfirm(true);}} />}
    {confirm && <>
      <Text>L’eliminazione è definitiva. Il profilo, gli annunci e i dati associati verranno cancellati quando possibile. Se esistono dati da conservare o contenuti condivisi, la richiesta sarà verificata prima dell’eliminazione.</Text>
      <Field label="Conferma la tua password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" autoCorrect={false} />
      <Field label="Scrivi ELIMINA per confermare" value={confirmationWord} onChangeText={setConfirmationWord} autoCapitalize="characters" autoCorrect={false} />
      <View style={s.row}>
        <Button quiet disabled={busy} label="Annulla" onPress={resetConfirmation} />
        <Button disabled={busy || !password || confirmationWord !== 'ELIMINA'} label="Elimina definitivamente" onPress={() => run(deleteAccount)} />
      </View>
      {manualHelp && <Button quiet disabled={busy} label="Invia richiesta di assistenza per l’eliminazione" onPress={() => run(() => submit('deletion'))} />}
    </>}
    {requests?.map(request => <Text key={request.id}>
      {privacyKinds[request.kind]} · {privacyStates[request.state]} · {new Date(request.created_at).toLocaleDateString('it-IT')}
    </Text>)}
    <Button quiet disabled={busy} label="Aggiorna richieste" onPress={() => run(async () => setRequests(await readRequests(user)))} />
  </View>;
}
