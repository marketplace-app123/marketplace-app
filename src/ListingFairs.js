import React, { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { db, result } from './supabase';
import { fairDate, tucanoAddress } from './fairs.mjs';

export const fairDayKey = row => row.fair_id + ':' + row.day;
const romeToday = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());

export function listingFairDays(id) {
  return result(db.from('listing_fair_days').select('fair_id,day,pickup,tucano_fair_days!inner(name,hours)')
    .eq('listing_id', id).gte('day', romeToday()).order('day'));
}

export function ListingFairDetails({ listing, styles: s }) {
  const [present, setPresent] = useState([]);
  useEffect(() => {
    let active = true;
    listingFairDays(listing).then(rows => { if (active) setPresent(rows); }).catch(() => {});
    return () => { active = false; };
  }, [listing]);
  if (!present.length) return null;
  return <View style={s.card}>
    <Text style={s.label}>Dove trovi l’espositore</Text>
    <Text>{tucanoAddress}</Text>
    {present.map(row => <Text key={fairDayKey(row)}>{row.tucano_fair_days.name} · {fairDate(row.day)}
      {row.tucano_fair_days.hours ? ' · ' + row.tucano_fair_days.hours : ''}{row.pickup ? ' · Ritiro disponibile' : ''}</Text>)}
  </View>;
}

export default function ListingFairs({ picked, onPick, pickup, onPickup, styles: s, Button, busy }) {
  const [expanded, setExpanded] = useState(false);
  const [days, setDays] = useState(null);
  const [loadError, setLoadError] = useState(false);

  async function toggle() {
    setExpanded(!expanded);
    if (expanded || days) return;
    try {
      setLoadError(false);
      setDays(await result(db.from('tucano_fair_days').select('fair_id,day,name').gte('day', romeToday()).order('day')));
    } catch {
      setLoadError(true);
    }
  }

  return <View style={s.card}>
    <Text style={s.label}>Presenza alle fiere</Text>
    <Button quiet disabled={busy} label={expanded ? 'Chiudi elenco fiere' : 'Scegli una o più fiere'} onPress={toggle} />
    {picked.length > 0 && <Text>{picked.length} giornate selezionate</Text>}
    {expanded && <>
      {loadError && <Text>Impossibile caricare le fiere. Chiudi e riapri l’elenco per riprovare.</Text>}
      {days?.length === 0 && <Text>Nessuna fiera disponibile nel calendario.</Text>}
      {days?.length > 1 && <View style={s.row}>
        <Button quiet disabled={busy || days.every(row => picked.some(selection => fairDayKey(selection) === fairDayKey(row)))}
          label="Seleziona tutte le giornate" onPress={() => onPick(days)} />
        {picked.length > 0 && <Button quiet disabled={busy} label="Azzera selezione" onPress={() => onPick([])} />}
      </View>}
      {days?.map(row => {
        const exists = picked.some(p => fairDayKey(p) === fairDayKey(row));
        return <Button key={fairDayKey(row)} disabled={busy} quiet={!exists}
          label={(exists ? '✓ ' : '') + row.name + ' · ' + fairDate(row.day)}
          onPress={() => onPick(exists ? picked.filter(p => fairDayKey(p) !== fairDayKey(row)) : [...picked, row])} />;
      })}
    </>}
    {picked.length > 0 && <>
      <View style={s.row}>
        <Text style={s.label}>Offri il ritiro a Tucano Fiere</Text>
        <Switch accessibilityLabel="Offri il ritiro a Tucano Fiere" disabled={busy}
          value={pickup} onValueChange={onPickup} />
      </View>
      {pickup && <Text>{tucanoAddress} · nelle giornate selezionate</Text>}
    </>}
  </View>;
}
