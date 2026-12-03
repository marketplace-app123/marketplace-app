import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { bundledFairs, fairDate, publishedFairs, tucanoAddress } from './fairs.mjs';

export default function FairCalendar({ Button, styles: s, onOpen }) {
  const [events, setEvents] = useState(bundledFairs);
  useEffect(() => {
    let mounted = true;
    publishedFairs().then(items => { if (mounted) setEvents(items); }).catch(() => {});
    return () => { mounted = false; };
  }, []);

  return <View style={s.card}>
    <Text style={s.heading}>Calendario Tucano Fiere</Text>
    <Text>{tucanoAddress}</Text>
    {events.length ? events.map(event => <View key={event.id}>
      <Text style={s.label}>{event.name}</Text>
      <Text>{event.days.map(fairDate).join(' · ')}{event.hours ? ' · ' + event.hours : ''}</Text>
    </View>) : <Text>Consulta il calendario ufficiale per i prossimi appuntamenti.</Text>}
    <Button quiet label="Calendario ufficiale e prenotazioni" onPress={onOpen} />
  </View>;
}
