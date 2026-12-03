import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { db, result } from './supabase';

const endpoint = process.env.EXPO_PUBLIC_SANDBOX_CHECKOUT_URL;
export const sandboxShippingAvailable = Boolean(endpoint) &&
  process.env.EXPO_PUBLIC_SANDBOX_SHIPPING_ENABLED === 'true';

const euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
async function request(path, payload) {
  const { session } = await result(db.auth.getSession());
  if (!session) throw new Error('Accedi per continuare.');
  const url = new URL(path, endpoint);
  const response = await fetch(url.href, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    redirect: 'error',
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Spedizione di prova non disponibile.');
  return body.data;
}

export default function SandboxShipping({ Button, Choices, Field, styles: s, run, busy, listing, onQuote }) {
  const [delivery, setDelivery] = useState('home');
  const [postal, setPostal] = useState('');
  const [points, setPoints] = useState(null);
  const [pointId, setPointId] = useState('');
  const [quotes, setQuotes] = useState(null);
  const postalValid = /^\d{5}$/.test(postal);

  return <View style={s.card}>
    <Text style={s.heading}>Stima di spedizione</Text>
    <Text>Inserisci il CAP di destinazione. La stima usa il pacco indicato dal venditore.</Text>
    <Choices values={{ home: 'Consegna a domicilio', pickup: 'Punto di ritiro' }} value={delivery}
      onChange={value => {
        if (busy) return;
        setDelivery(value);
        setQuotes(null);
        onQuote(null);
      }} />
    <Field label="CAP di destinazione" value={postal} maxLength={5} keyboardType="number-pad" editable={!busy}
      onChangeText={value => {
        setPostal(value);
        setQuotes(null);
        onQuote(null);
        setPoints(null);
        setPointId('');
      }} />
    {delivery === 'pickup' && <>
      <Button quiet label="Cerca punti di ritiro" disabled={busy || !postalValid} onPress={() => run(async () => {
        setQuotes(null);
        onQuote(null);
        setPointId('');
        setPoints(null);
        setPoints(await request('/shipping/pickup-points', { postal: postal }));
      })} />
      {points?.length === 0 && <Text>Nessun punto di ritiro disponibile per questo CAP.</Text>}
      {points?.length > 0 && <Choices value={pointId} values={Object.fromEntries(points.map(point => {
        const address = point.address;
        const street = [address?.street, address?.house_number].filter(Boolean).join(' ');
        return [point.id, [point.name, street, address?.city].filter(Boolean).join(' · ') || point.id];
      }))} onChange={value => {
        if (busy) return;
        setPointId(value);
        setQuotes(null);
        onQuote(null);
      }} />}
    </>}
    <Button label="Calcola stima" disabled={busy || !postalValid ||
      (delivery === 'pickup' && !pointId)} onPress={() => run(async () => {
      setQuotes(null);
      onQuote(null);
      setQuotes(await request('/shipping/quotes', {
        toPostalCode: postal, delivery, listingId: listing,
        servicePointId: delivery === 'pickup' ? pointId : undefined,
      }));
    })} />
    {quotes?.length === 0 && <Text>Nessuna tariffa disponibile per questi dati.</Text>}
    {quotes?.map((quote, index) => <Button key={quote.quoteId ?? index} quiet disabled={busy || !quote.quoteId}
      label={'Scegli ' + (quote.name || quote.id) + ' · ' + euro.format(quote.cents / 100)}
      onPress={() => onQuote(quote)} />)}
  </View>;
}
