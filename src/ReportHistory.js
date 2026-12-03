import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { db, result } from './supabase';

const labels = {
  open:'Ricevuta', reviewing:'In esame', action_taken:'Intervento registrato', dismissed:'Archiviata',
};

export default function ReportHistory({ user, Button, styles: s, run, busy }) {
  const [reports, setReports] = useState(null);

  function load() {
    return result(db.from('reports').select('id,listing_id,created_at,reason,review_state,decision_reason')
      .eq('reporter_id', user).order('created_at', { ascending:false }).limit(20));
  }

  useEffect(() => {
    let active = true;
    load().then(rows => { if (active) setReports(rows); }).catch(() => {});
    return () => { active = false; };
  }, [user]);

  return <View style={s.card}>
    <Text style={s.heading}>Le tue segnalazioni</Text>
    {reports?.length === 0 && <Text>Nessuna segnalazione inviata.</Text>}
    {reports?.map(item => <View key={item.id}>
      <Text>{item.listing_id ? 'Annuncio' : 'Utente'} · {labels[item.review_state]} · {new Date(item.created_at).toLocaleDateString('it-IT')}</Text>
      <Text>{item.reason}</Text>
      {item.decision_reason && <Text>{item.decision_reason}</Text>}
    </View>)}
    <Button quiet label="Aggiorna segnalazioni" disabled={busy} onPress={() => run(async () => setReports(await load()))} />
  </View>;
}
