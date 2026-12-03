import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { db, result } from './supabase';

const labels = {
  reserved: 'In attesa di pagamento', paid: 'Pagato in sandbox', received: 'Ricezione confermata',
  disputed: 'Contestato', expired: 'Scaduto', refunded: 'Rimborsato in sandbox', settled: 'Concluso',
};
const euros = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });

export default function SandboxOrders({ user, Button, styles: s, run, busy }) {
  const [orders, setOrders] = useState([]);
  const query = () => result(db.from('sandbox_orders').select('*,listings(title)')
    .order('created_at', { ascending: false }).limit(50));

  useEffect(() => {
    let current = true;
    query().then(rows => { if (current) setOrders(rows); }).catch(() => {});
    return () => { current = false; };
  }, [user]);

  return <View style={s.card}>
    <Text style={s.heading}>Acquisti e vendite di prova</Text>
    <Button quiet disabled={busy} label="Aggiorna ordini di prova" onPress={() => run(async () => setOrders(await query()))} />
    {!orders.length && <Text>Nessun ordine di prova.</Text>}
    {orders.map(order => <View key={order.id} style={s.card}>
      <Text style={s.label}>{order.listings?.title || 'Articolo'}</Text>
      <Text>{order.buyer_id === user ? 'Acquisto' : 'Vendita'} · {labels[order.state]}</Text>
      <Text>{euros.format(order.total_cents / 100)}</Text>
      {order.buyer_id === user && order.state === 'paid' && <Button disabled={busy}
        label="Conferma ricezione di prova" onPress={() => run(async () => {
          await result(db.rpc('confirm_sandbox_receipt',{ order_uuid:order.id }));
          setOrders(await query());
        })} />}
    </View>)}
  </View>;
}
