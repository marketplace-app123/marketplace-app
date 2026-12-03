import React, { useEffect, useState } from 'react';
import { Linking, Platform, Text, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import SandboxShipping, { sandboxShippingAvailable } from './SandboxShipping';
import { db, result } from './supabase';
import { fairDayKey, listingFairDays } from './ListingFairs';
import { fairDate, tucanoAddress } from './fairs.mjs';

const endpoint = process.env.EXPO_PUBLIC_SANDBOX_CHECKOUT_URL;
export const sandboxCheckoutAvailable = Boolean(endpoint);
const euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const price = cents => euro.format(cents / 100);

export async function requestSandboxCheckout(payload) {
  const { session } = await result(db.auth.getSession());
  if (!session) throw new Error('Accedi per continuare.');
  const response = await fetch(new URL('/checkout', endpoint).href, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(data.error || 'Checkout di prova non disponibile.');
    error.status = response.status;
    throw error;
  }
  if (new URL(data.url).origin !== 'https://checkout.stripe.com' || !data.id?.startsWith('cs_test_')) {
    throw new Error('Collegamento al checkout di prova non valido.');
  }
  return data;
}

export function openSandboxCheckout(url) {
  if (Platform.OS === 'web') {
    window.location.assign(url);
    return;
  }
  return Linking.openURL(url);
}

export default function SandboxCheckout({ listing, offer, onNativeCheckoutOpened, Button, Choices, Field, styles: s, run, busy }) {
  const [shippingQuote, setShippingQuote] = useState(null);
  const [delivery, setDelivery] = useState('in_person');
  const [requestId, setRequestId] = useState(null);
  const [checkout, setCheckout] = useState(null);
  const [pickupDays, setPickupDays] = useState([]);
  const [pickupKey, setPickupKey] = useState('');
  const chosen = pickupDays.find(row => fairDayKey(row) === pickupKey);
  useEffect(() => {
    let active = true;
    listingFairDays(listing).then(rows => { if (active) setPickupDays(rows.filter(row => row.pickup)); }).catch(() => {});
    return () => { active = false; };
  }, [listing]);

  async function prepare() {
    const id = requestId || randomUUID();
    setRequestId(id);
    setCheckout(await requestSandboxCheckout({
      listingId: listing, requestId: id, fulfillment: delivery, offerId: offer?.id,
      shippingQuoteId: delivery === 'shipping' ? shippingQuote?.quoteId : undefined,
      pickupFairId: delivery === 'tucano_fiere' ? chosen?.fair_id : undefined,
      pickupDay: delivery === 'tucano_fiere' ? chosen?.day : undefined,
    }).catch(error => {
      if (error.status === 409 && delivery === 'shipping') {
        setRequestId(null);
        setShippingQuote(null);
      }
      throw error;
    }));
  }

  return <View style={s.card}>
    <Text style={s.heading}>Acquisto di prova</Text>
    <Text>Usa esclusivamente dati di test. Questa operazione non trasferisce denaro reale.</Text>
    {!requestId && <Choices values={{
      in_person: 'Ritiro a mano',
      ...(pickupDays.length > 0 && { tucano_fiere: 'Ritiro a Tucano Fiere' }),
      ...(sandboxShippingAvailable && { shipping: 'Spedizione' }),
    }} value={delivery} onChange={value => {
      if (busy) return;
      setDelivery(value);
      setShippingQuote(null);
    }} />}
    {delivery === 'shipping' && !requestId && <SandboxShipping listing={listing} onQuote={setShippingQuote}
      Button={Button} Choices={Choices} Field={Field} styles={s} run={run} busy={busy} />}
    {delivery === 'shipping' && shippingQuote && !checkout &&
      <Text>Spedizione scelta: {shippingQuote.name || shippingQuote.id} · {price(shippingQuote.cents)}</Text>}
    {delivery === 'tucano_fiere' && <>
      <Text>{tucanoAddress}</Text>
      {!requestId && <Choices values={Object.fromEntries(pickupDays.map(row => [
        fairDayKey(row), row.tucano_fair_days.name + ' · ' + fairDate(row.day),
      ]))} value={pickupKey} onChange={setPickupKey} />}
      {requestId && chosen && <Text>{chosen.tucano_fair_days.name} · {fairDate(chosen.day)}</Text>}
    </>}
    {checkout ? <>
      <Text>Articolo: {price(checkout.quote.itemCents)}</Text>
      <Text>Consegna: {price(checkout.quote.shippingCents)}</Text>
      <Text>Protezione acquisti: {price(checkout.quote.protectionCents)}</Text>
      <Text style={s.price}>Totale: {price(checkout.quote.totalCents)}</Text>
      <Button label="Apri Stripe in modalità di prova" disabled={busy}
        onPress={() => run(async () => {
          await openSandboxCheckout(checkout.url);
          if (Platform.OS !== 'web') onNativeCheckoutOpened();
        })} />
    </> : <Button label="Prepara riepilogo di prova" disabled={busy || (delivery === 'tucano_fiere' && !chosen) || (delivery === 'shipping' && !shippingQuote)} onPress={() => run(prepare)} />}
  </View>;
}
