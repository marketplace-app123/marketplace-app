import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { db, result } from './supabase';
import SandboxCheckout, { sandboxCheckoutAvailable } from './SandboxCheckout';
import { parsePrice } from './market-rules.mjs';

const eur = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const statusLabels = {
  open: 'In attesa', countered: 'Controfferta inviata', accepted: 'Accettata', declined: 'Rifiutata', withdrawn: 'Ritirata',
};

export default function Offers({ conversation, user, onNativeCheckoutOpened, Button, Field, Choices, styles: s, run, busy }) {
  const [offers, setOffers] = useState([]);
  const [ready, setReady] = useState(false);
  const [price, setPrice] = useState('');
  async function load() {
    setOffers(await result(db.from('offers').select('*').eq('conversation_id', conversation.id)
      .order('created_at', { ascending: false }).order('id').limit(20)));
    setReady(true);
  }
  useEffect(() => {
    let current = true;
    result(db.from('offers').select('*').eq('conversation_id', conversation.id)
      .order('created_at', { ascending: false }).order('id').limit(20))
      .then(rows => { if (current) { setOffers(rows); setReady(true); } }).catch(() => {});
    return () => { current = false; };
  }, [conversation.id]);
  const open = offers.find(offer => offer.status === 'open');
  const incoming = open && open.proposed_by !== user;
  const accepted = offers.find(offer => offer.status === 'accepted');
  async function decide(decision) {
    await result(db.rpc('decide_offer', {
      conversation_uuid: conversation.id, offer_uuid: open.id, decision,
    }));
    await load();
  }
  return <View style={s.card}>
    <Text style={s.heading}>Offerte</Text>
    <Text>L’accettazione registra l’accordo sul prezzo. I pagamenti protetti saranno attivati dopo il collaudo.</Text>
    {offers.map(offer => <Text key={offer.id}>
      {eur.format(offer.amount_cents / 100)} · {offer.proposed_by === user ? 'Tu' : 'Interlocutore'} · {statusLabels[offer.status]}
    </Text>)}
    <Button quiet label="Aggiorna offerte" disabled={busy} onPress={() => run(load)} />
    {ready && (!open || incoming) && <>
      <Field label={incoming ? 'Controfferta (€)' : 'Importo offerta (€)'}
        value={price} onChangeText={setPrice} keyboardType="decimal-pad" />
      <Button disabled={busy || !price.trim()} label={incoming ? 'Invia controfferta' : 'Invia offerta'}
        onPress={() => run(async () => {
          await result(db.rpc('propose_offer', {
            conversation_uuid: conversation.id, amount: parsePrice(price), replaces: open?.id ?? null,
          }));
          setPrice('');
          await load();
        })} />
    </>}
    {open && <View style={s.row}>
      {incoming ? <>
        <Button label="Accetta offerta" disabled={busy} onPress={() => run(() => decide('accepted'))} />
        <Button quiet label="Rifiuta offerta" disabled={busy} onPress={() => run(() => decide('declined'))} />
      </> : <Button quiet label="Ritira offerta" disabled={busy} onPress={() => run(() => decide('withdrawn'))} />}
    </View>}
    {sandboxCheckoutAvailable && accepted && conversation.buyer === user && <SandboxCheckout
      key={accepted.id} listing={conversation.listing} offer={accepted} onNativeCheckoutOpened={onNativeCheckoutOpened}
      Button={Button} Choices={Choices} Field={Field} styles={s} run={run} busy={busy} />}
  </View>;
}
