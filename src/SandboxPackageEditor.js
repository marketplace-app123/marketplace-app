import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { db, result } from './supabase';

const fields = {
  postal_code: ['CAP di partenza', 5],
  weight_grams: ['Peso del pacco (g)', 5],
  length_cm: ['Lunghezza (cm)', 3],
  width_cm: ['Larghezza (cm)', 3],
  height_cm: ['Altezza (cm)', 3],
};

export default function SandboxPackageEditor({ listingId, Button, Field, styles: s, run, busy }) {
  const [values, setValues] = useState(null);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);

  async function load() {
    const row = await result(db.from('sandbox_listing_packages')
      .select(Object.keys(fields).join(',')).eq('listing_id', listingId).maybeSingle());
    return Object.fromEntries(Object.keys(fields).map(key => [key, String(row?.[key] ?? '')]));
  }

  useEffect(() => {
    let active = true;
    load().then(row => { if (active) setValues(row); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [listingId]);

  return <View style={s.card}>
    <Text style={s.heading}>Pacco per la spedizione di prova</Text>
    {failed && <Button quiet label="Ricarica dati del pacco" disabled={busy} onPress={() => run(async () => {
      setValues(await load());
      setFailed(false);
    })} />}
    {values && <>
      {Object.entries(fields).map(([key, [label, maxLength]]) => <Field key={key} label={label}
        value={values[key]} maxLength={maxLength} keyboardType="number-pad" editable={!busy}
        onChangeText={value => {
          setSaved(false);
          setValues(current => ({ ...current, [key]: value }));
        }} />)}
      <Button quiet label="Salva dati del pacco" disabled={busy || !Object.values(values).every(value => /^\d+$/.test(value))}
        onPress={() => run(async () => {
          await result(db.rpc('save_sandbox_listing_package', {
            item_uuid: listingId, origin_postal: values.postal_code,
            grams: Number(values.weight_grams), length: Number(values.length_cm),
            width: Number(values.width_cm), height: Number(values.height_cm),
          }));
          setSaved(true);
        })} />
      {saved && <Text accessibilityLiveRegion="polite">Dati del pacco salvati.</Text>}
    </>}
  </View>;
}
