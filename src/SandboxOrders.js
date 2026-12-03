import React, { useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { openSandboxCheckout, requestSandboxCheckout } from './SandboxCheckout';
import { db, result } from './supabase';
import { fairDate, tucanoAddress } from './fairs.mjs';

const labels = {
  reserved: 'In attesa di pagamento', paid: 'Pagato in sandbox', received: 'Ricezione confermata',
  disputed: 'Contestato', expired: 'Scaduto', refunded: 'Rimborsato in sandbox', settled: 'Concluso',
};
const euros = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });

function ShipmentTracking({ order, user, Button, Field, run, busy, onUpdate }) {
  const [code, setCode] = useState(order.shipment_tracking_code ?? '');
  return <View>
    {order.shipment_tracking_code && <Text selectable>Tracciamento di prova · {order.shipment_tracking_code}</Text>}
    {order.seller_id === user && order.state === 'paid' && <>
      <Field label="Codice di tracciamento di prova" value={code} onChangeText={setCode}
        autoCapitalize="characters" maxLength={80} editable={!busy} />
      <Button quiet label="Salva codice di tracciamento" disabled={busy || !code.trim() ||
        code.trim() === order.shipment_tracking_code} onPress={() => run(async () => {
        await result(db.rpc('set_sandbox_shipment_tracking', { order_uuid: order.id, tracking_code: code }));
        await onUpdate();
      })} />
    </>}
  </View>;
}

function BuyerDispute({ order, Button, Field, run, busy, onUpdate }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  return open ? <View>
    <Field label="Descrivi il problema" value={reason} onChangeText={setReason} multiline
      maxLength={1000} editable={!busy} />
    <Button label="Invia contestazione di prova" disabled={busy || reason.trim().length < 10}
      onPress={() => run(async () => {
        await result(db.rpc('open_sandbox_buyer_dispute', { order_uuid: order.id, dispute_reason: reason }));
        await onUpdate();
      })} />
    <Button quiet label="Annulla" disabled={busy} onPress={() => setOpen(false)} />
  </View> : <Button quiet label="Contesta ordine di prova" disabled={busy} onPress={() => setOpen(true)} />;
}

export default function SandboxOrders({ user, returnedFromCheckout, onReturnChecked, Button, Choices, Field, styles: s, run, busy }) {
  const [orders, setOrders] = useState([]);
  const [reviewOrder, setReviewOrder] = useState(null);
  const [rating, setRating] = useState('');
  const [comment, setComment] = useState('');
  const query = () => result(db.from('sandbox_orders').select('*,sandbox_order_reviews(rating,comment),sandbox_buyer_disputes(outcome,outcome_reason)')
    .order('created_at', { ascending: false }).limit(50));

  useEffect(() => {
    let current = true;
    let latest = 0;
    let retry;
    let retriesRemaining = returnedFromCheckout ? 5 : 0;
    function refresh() {
      clearTimeout(retry);
      const request = ++latest;
      query().then(rows => {
        if (current && request === latest) setOrders(rows);
      }).catch(() => {}).finally(() => {
        if (!current || request !== latest || !returnedFromCheckout) return;
        if (retriesRemaining === 0) onReturnChecked();
        else {
          retriesRemaining -= 1;
          retry = setTimeout(refresh, 3000);
        }
      });
    }
    refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => {
      current = false;
      clearTimeout(retry);
      subscription.remove();
    };
  }, [user, returnedFromCheckout, onReturnChecked]);

  return <View style={s.card}>
    <Text style={s.heading}>Acquisti e vendite di prova</Text>
    <Button quiet disabled={busy} label="Aggiorna ordini di prova" onPress={() => run(async () => setOrders(await query()))} />
    {!orders.length && <Text>Nessun ordine di prova.</Text>}
    {orders.map(order => {
      const review = order.sandbox_order_reviews;
      const dispute = order.sandbox_buyer_disputes;
      const canDispute = order.buyer_id === user && !dispute && (order.state === 'paid' ||
        (order.state === 'received' && order.received_at &&
          Date.now() < Date.parse(order.received_at) + order.dispute_hours * 3600000));
      const canReview = order.buyer_id === user && order.received_at &&
        ['received', 'settled'].includes(order.state) && !review;
      return <View key={order.id} style={s.card}>
        <Text style={s.label}>{order.listing_title}</Text>
        <Text>{order.buyer_id === user ? 'Acquisto' : 'Vendita'} · {labels[order.state]}</Text>
        <Text>{euros.format(order.total_cents / 100)}</Text>
        {order.fulfillment === 'shipping' && order.shipping_destination_postal_code && <Text>
          {order.shipping_service_point_id
            ? 'Punto di ritiro · ' + (order.shipping_service_point_name || order.shipping_service_point_id)
            : 'Consegna a domicilio'} · {order.shipping_destination_postal_code}
        </Text>}
        {order.fulfillment === 'shipping' && <ShipmentTracking order={order} user={user}
          Button={Button} Field={Field} run={run} busy={busy} onUpdate={async () => setOrders(await query())} />}
        {order.pickup_day && <Text>{tucanoAddress} · {fairDate(order.pickup_day)}</Text>}
        {order.buyer_id === user && order.state === 'reserved' && <Button disabled={busy}
          label="Riprendi pagamento di prova" onPress={() => run(async () => {
            const checkout = await requestSandboxCheckout({
              listingId: order.listing_id, requestId: order.purchase_request_id, fulfillment: order.fulfillment,
              offerId: order.accepted_offer_id ?? undefined, shippingQuoteId: order.shipping_quote_id ?? undefined,
              pickupFairId: order.pickup_fair_id ?? undefined, pickupDay: order.pickup_day ?? undefined,
            });
            await openSandboxCheckout(checkout.url);
          })} />}
        {order.buyer_id === user && order.state === 'paid' && <Button disabled={busy}
          label="Conferma ricezione di prova" onPress={() => run(async () => {
            await result(db.rpc('confirm_sandbox_receipt',{ order_uuid:order.id }));
            setOrders(await query());
          })} />}
        {dispute?.outcome && <Text>
          {dispute.outcome === 'refunded' ? 'Rimborso confermato' : 'Contestazione respinta'} · {dispute.outcome_reason}
        </Text>}
        {canDispute && <BuyerDispute order={order} Button={Button} Field={Field} run={run}
          busy={busy} onUpdate={async () => setOrders(await query())} />}
        {review && <View>
          <Text style={s.label}>Recensione di prova · {review.rating}/5</Text>
          {review.comment ? <Text>{review.comment}</Text> : null}
        </View>}
        {canReview && reviewOrder !== order.id && <Button quiet disabled={busy}
          label="Scrivi recensione di prova" onPress={() => {
            setReviewOrder(order.id);
            setRating('');
            setComment('');
          }} />}
        {canReview && reviewOrder === order.id && <>
          <Choices values={{ 1: '1 su 5', 2: '2 su 5', 3: '3 su 5', 4: '4 su 5', 5: '5 su 5' }}
            value={rating} onChange={setRating} />
          <Field label="Commento facoltativo" value={comment} onChangeText={setComment}
            multiline maxLength={500} />
          <Button label="Invia recensione di prova" disabled={busy || !rating} onPress={() => run(async () => {
            await result(db.rpc('review_sandbox_order', {
              order_uuid: order.id, stars: Number(rating), review_comment: comment,
            }));
            setOrders(await query());
            setReviewOrder(null);
          })} />
          <Button label="Annulla recensione" quiet disabled={busy} onPress={() => setReviewOrder(null)} />
        </>}
      </View>;
    })}
  </View>;
}
