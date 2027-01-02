import PrivacyRequests from './src/PrivacyRequests';
import ReportHistory from './src/ReportHistory';
import FairCalendar from './src/FairCalendar';
import ListingFairs, { ListingFairDetails, listingFairDays } from './src/ListingFairs';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Image, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import * as ExpoLinking from 'expo-linking';
import * as ImagePicker from 'expo-image-picker';
import AdminPanel from './src/AdminPanel';
import Offers from './src/Offers';
import SandboxPackageEditor from './src/SandboxPackageEditor';
import { sandboxShippingAvailable } from './src/SandboxShipping';
import SandboxOrders from './src/SandboxOrders';
import SandboxCheckout, { sandboxCheckoutAvailable } from './src/SandboxCheckout';
import { db, result } from './src/supabase';
import { categories, listingInput, parsePrice } from './src/market-rules.mjs';

const website = 'https://www.eventiefiere.com';
const oldMarket = 'https://marketplace.eventiefiere.com';
const photoSizeLimit = 5 * 1024 * 1024;
const listingAuthorizationVersion = '2026-12-10';
const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];

function photoContentType(bytes) {
  const header = new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 12));
  if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) return 'image/jpeg';
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => header[index] === value)) {
    return 'image/png';
  }
  if (String.fromCharCode(...header.slice(0, 4)) === 'RIFF' &&
      String.fromCharCode(...header.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}
const publicMarketOrigin = process.env.EXPO_PUBLIC_MARKET_ORIGIN;
const listingIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const red = '#b91d32';
const tabs = ['Home', 'Preferiti', 'Vendi', 'Chat', 'Profilo'];
const kinds = { sale: 'Vendo', wanted: 'Cerco', lot: 'Lotto' };
const states = { pending: 'In moderazione', active: 'Attivo', rejected: 'Respinto', sold: 'Venduto', withdrawn: 'Ritirato' };
const emptyListing = { title: '', description: '', city: '', price: '', category: 'Moda', kind: 'sale' };
const emptyFilters = { q: '', city: '', min: '', max: '', category: '' };
const euro = new Intl.NumberFormat('it-IT', { style: 'currency', currency: 'EUR' });
const authRedirect = () => Platform.OS === 'web' ? ExpoLinking.createURL('/') : ExpoLinking.createURL('auth', { isTripleSlashed: true });
const searchTerm = value => value.trim().replace(/[%_*\\]/g, ' ');

function Button({ label, onPress, quiet, disabled }) {
  return <Pressable accessibilityRole="button" disabled={disabled} onPress={onPress}
    style={[s.button, quiet && s.quiet, disabled && s.disabled]}>
    <Text style={quiet ? s.quietText : s.buttonText}>{label}</Text>
  </Pressable>;
}

function Field({ label, ...props }) {
  return <View style={s.field}><Text style={s.label}>{label}</Text>
    <TextInput accessibilityLabel={label} placeholderTextColor="#6d6263" style={s.input} {...props} />
  </View>;
}

function Choices({ values, value, onChange }) {
  return <View style={s.row}>{Object.entries(values).map(([id, label]) =>
    <Pressable accessibilityRole="button" aria-pressed={value === id} accessibilityState={{ selected: value === id }}
      key={id} onPress={() => onChange(id)} style={[s.chip, value === id && s.chipSelected]}>
      <Text style={value === id ? s.buttonText : s.quietText}>{label}</Text>
    </Pressable>)}</View>;
}

async function photosFor(id) {
  const bucket = db.storage.from('listing-photos');
  const files = await result(bucket.list(id, { limit: 18 }));
  return Promise.all(files.filter(file => file.id).map(async file =>
    (await result(bucket.createSignedUrl(id + '/' + file.name, 600))).signedUrl));
}

function Listing({ item, onOpen, trailing }) {
  const [images, setImages] = useState([]);
  useEffect(() => {
    let current = true;
    setImages([]);
    photosFor(item.id).then(urls => { if (current) setImages(urls); }).catch(() => {});
    return () => { current = false; };
  }, [item.id, item.updated_at]);
  return <View style={s.card}>
    <Pressable accessibilityRole="button" onPress={onOpen} style={s.stack}>
      {images[0] && <Image source={{ uri: images[0] }} style={s.cardImage} />}
      <Text style={s.meta}>{kinds[item.kind]} · {item.category} · {item.city}</Text>
      <Text style={s.heading}>{item.title}</Text>
      <Text style={s.price}>{euro.format(item.price_cents / 100)}</Text>
    </Pressable>
    {trailing}
  </View>;
}

function Marketplace() {
  const [tab, setTab] = useState('Home');
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [returnedFromCheckout, setReturnedFromCheckout] = useState(false);
  const finishCheckoutReturn = useCallback(() => setReturnedFromCheckout(false), []);
  const [canAdmin, setCanAdmin] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [founder, setFounder] = useState(null);
  const [mode, setMode] = useState('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [sellerType, setSellerType] = useState('private');
  const [notice, setNotice] = useState('');
  const [paymentNotice, setPaymentNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [filters, setFilters] = useState(emptyFilters);
  const [applied, setApplied] = useState(emptyFilters);
  const [catalog, setCatalog] = useState([]);
  const [more, setMore] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailPhotos, setDetailPhotos] = useState([]);
  const [storefront, setStorefront] = useState(null);
  const [favorites, setFavorites] = useState([]);
  const [own, setOwn] = useState([]);
  const [form, setForm] = useState(emptyListing);
  const [editing, setEditing] = useState(null);
  const [pickedPhotos, setPickedPhotos] = useState([]);
  const [socialConsent, setSocialConsent] = useState(false);
  const [contentAuthorized, setContentAuthorized] = useState(false);
  const [pickedFairDays, setPickedFairDays] = useState([]);
  const [fairPickup, setFairPickup] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [conversations, setConversations] = useState([]);
  const [conversation, setConversation] = useState(null);
  const [messages, setMessages] = useState([]);
  const [message, setMessage] = useState('');
  const [report, setReport] = useState('');
  const running = useRef(false);
  const user = session?.user.id;

  async function run(action) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setNotice('');
    try { await action(); }
    catch (error) { setNotice(error?.message || 'Operazione non riuscita. Riprova.'); }
    finally { running.current = false; setBusy(false); }
  }

  useEffect(() => {
    if (!db) return;
    let active = true;
    db.auth.getSession().then(({ data }) => { if (active) setSession(data.session); });
    const { data: { subscription } } = db.auth.onAuthStateChange((event, next) => {
      setSession(next);
      if (event === 'PASSWORD_RECOVERY') { setMode('newPassword'); setTab('Profilo'); }
    });
    const state = AppState.addEventListener('change', next => {
      if (Platform.OS === 'web') return;
      if (next === 'active') db.auth.startAutoRefresh();
      else db.auth.stopAutoRefresh();
    });
    async function handleLink(url) {
      if (!url || Platform.OS === 'web') return;
      const { path, queryParams } = ExpoLinking.parse(url);
      if (path !== 'auth' && path !== 'auth/recovery') return;
      if (typeof queryParams?.code !== 'string') return;
      const { error } = await db.auth.exchangeCodeForSession(queryParams.code);
      if (error) setNotice('Link scaduto o già utilizzato.');
      else if (path === 'auth/recovery') { setMode('newPassword'); setTab('Profilo'); }
    }
    if (Platform.OS === 'web' && sandboxCheckoutAvailable) {
      const current = new URL(window.location.href);
      const payment = current.searchParams.get('payment');
      if (payment === 'return' || payment === 'cancel') {
        setReturnedFromCheckout(payment === 'return');
        setTab('Profilo');
        setPaymentNotice(payment === 'return'
          ? 'Se hai completato il pagamento, lo stato dell’ordine si aggiorna dopo la conferma di Stripe.'
          : 'Se hai annullato il pagamento, puoi controllare lo stato nei tuoi ordini.');
        current.searchParams.delete('payment');
        window.history.replaceState(window.history.state, '', current.href);
      }
    }
    const links = Linking.addEventListener('url', event => handleLink(event.url));
    Linking.getInitialURL().then(handleLink).catch(() => {});
    return () => { active = false; subscription.unsubscribe(); state.remove(); links.remove(); };
  }, []);

  useEffect(() => {
    setProfile(null);
    setCanAdmin(false);
    setAdminOpen(false);
    setFounder(null);
    setFavorites([]);
    setOwn([]);
    setConversations([]);
    setConversation(null);
    setMessages([]);
    setMessage('');
    setEditing(null);
    setForm(emptyListing);
    setContentAuthorized(false);
    setPickedPhotos([]);
    setSocialConsent(false);
    setPickedFairDays([]);
    setFairPickup(false);
    if (!user) return;
    let active = true;
    result(db.from('profiles').select('*').eq('id', user).maybeSingle()).then(data => {
      if (!active) return;
      setProfile(data);
      setDisplayName(data?.display_name || '');
      setSellerType(data?.seller_type || 'private');
    }).catch(error => { if (active) setNotice(error.message); });
    result(db.rpc('can_access_market_admin')).then(value => { if (active) setCanAdmin(value); }).catch(() => {});
    result(db.from('founding_sellers').select('number').eq('seller_id', user).maybeSingle())
      .then(value => { if (active) setFounder(value?.number); }).catch(() => {});
    return () => { active = false; };
  }, [user]);

  const [restriction, setRestriction] = useState(null);
  useEffect(() => {
    if (!user || tab !== 'Profilo') return;
    let active = true;
    result(db.from('market_account_restrictions').select('reason').eq('user_id', user).maybeSingle())
      .then(data => { if (active) setRestriction(data ? { user, reason: data.reason } : null); })
      .catch(() => { if (active) setRestriction(null); });
    return () => { active = false; setRestriction(null); };
  }, [user, tab]);

  async function catalogPage(f, offset) {
    let query = db.from('listings').select('*').eq('status', 'active')
      .order('created_at', { ascending: false }).order('id').range(offset, offset + 24);
    if (f.q.trim()) query = query.ilike('title', '%' + searchTerm(f.q) + '%');
    if (f.city.trim()) query = query.ilike('city', '%' + searchTerm(f.city) + '%');
    if (f.category) query = query.eq('category', f.category);
    if (f.min.trim()) query = query.gte('price_cents', parsePrice(f.min));
    if (f.max.trim()) query = query.lte('price_cents', parsePrice(f.max));
    const data = await result(query);
    setCatalog(previous => offset ? [...previous, ...data.slice(0, 24)] : data.slice(0, 24));
    setMore(data.length > 24);
    setApplied(f);
  }

  useEffect(() => {
    if (!db) return;
    run(async () => {
      await catalogPage(emptyFilters, 0);
      if (Platform.OS !== 'web') return;
      const listingId = new URL(globalThis.location.href).searchParams.get('annuncio');
      if (!listingId || !listingIdPattern.test(listingId)) return;
      const record = await result(db.from('listings').select('*').eq('id', listingId).eq('status', 'active').maybeSingle());
      if (!record) { setNotice('Questo annuncio non è disponibile.'); return; }
      setDetail(record);
      setDetailPhotos(await photosFor(record.id));
    });
  }, []);

  async function loadOwn() {
    setOwn(await result(db.from('listings').select('*').eq('seller_id', user)
      .order('created_at', { ascending: false }).limit(100)));
  }

  async function loadFavorites() {
    const data = await result(db.from('favorites').select('listings(*)').eq('user_id', user).limit(100));
    setFavorites(data.map(row => row.listings).filter(Boolean));
  }

  async function loadConversations() {
    setConversations(await result(db.from('conversations').select('id,buyer_id,seller_id,listing_id,listings(title,kind)')
      .order('id').limit(100)));
  }

  function go(next) {
    if (busy) return;
    setDetail(null);
    setStorefront(null);
    setConversation(null);
    setNotice('');
    setTab(next);
    if (next !== 'Profilo') setPaymentNotice('');
    setCalendarOpen(false);
    if (!profile) return;
    if (next === 'Profilo') run(loadOwn);
    if (next === 'Preferiti') run(loadFavorites);
    if (next === 'Chat') run(loadConversations);
  }

  function showOrdersAfterNativeCheckout() {
    setDetail(null);
    setStorefront(null);
    setConversation(null);
    setCalendarOpen(false);
    setTab('Profilo');
    setPaymentNotice('Quando torni nell’app, controlla lo stato nei tuoi ordini di prova.');
  }

  async function openListing(item) {
    setDetail(item);
    setDetailPhotos([]);
    setReport('');
    await run(async () => { setDetailPhotos(await photosFor(item.id)); });
  }

  async function openStorefront(id) {
    const [seller, listings, verified] = await Promise.all([
      result(db.from('profiles').select('display_name,seller_type').eq('id', id).single()),
      result(db.from('listings').select('*').eq('seller_id', id).eq('status', 'active')
        .order('created_at', { ascending: false }).limit(50)),
      result(db.rpc('is_verified_exhibitor', { profile_uuid: id })),
    ]);
    setStorefront({ seller, listings, verified });
    setDetail(null);
  }

  async function shareListing(item) {
    const origin = publicMarketOrigin || (Platform.OS === 'web' ? globalThis.location.origin : null);
    if (!origin) throw new Error('Il collegamento pubblico del marketplace non è ancora configurato.');
    const url = new URL('/', origin);
    url.searchParams.set('annuncio', item.id);
    if (Platform.OS === 'web') {
      if (globalThis.navigator.share) await globalThis.navigator.share({ title: item.title, url: url.href });
      else {
        await globalThis.navigator.clipboard.writeText(url.href);
        setNotice('Link copiato.');
      }
    } else await Share.share({ title: item.title, message: item.title + ' ' + url.href });
  }

  async function openConversation(id, recipient, kind, listing, buyer) {
    const data = await result(db.from('messages').select('*').eq('conversation_id', id)
      .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100));
    setMessages(data.reverse());
    setConversation({ id, recipient, kind, listing, buyer });
  }

  async function submitAccount() {
    if (mode === 'newPassword') {
      await result(db.auth.updateUser({ password }));
      setMode('login');
      setNotice('Password aggiornata.');
    } else if (mode === 'register') {
      await result(db.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: authRedirect() } }));
      setNotice('Controlla la tua email per confermare la registrazione.');
    } else if (mode === 'recover') {
      await result(db.auth.resetPasswordForEmail(email.trim(),
        { redirectTo: Platform.OS === 'web' ? authRedirect() : ExpoLinking.createURL('auth/recovery', { isTripleSlashed: true }) }));
      setNotice('Se l’indirizzo è registrato, riceverai le istruzioni via email.');
    } else {
      await result(db.auth.signInWithPassword({ email: email.trim(), password }));
      setTab('Profilo');
    }
    setPassword('');
  }

  async function saveProfile() {
    const name = displayName.trim();
    if (name.length < 2 || name.length > 80) throw new Error('Inserisci un nome pubblico da 2 a 80 caratteri.');
    const saved = await result(db.from('profiles').upsert({ id: user, display_name: name, seller_type: sellerType })
      .select().single());
    setProfile(saved);
    setNotice('Profilo salvato.');
  }

  async function choosePhotos() {
    const remaining = 6 - pickedPhotos.length - (editing?.uploaded || 0);
    if (remaining <= 0) return;
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: remaining, quality: 0.8,
    });
    if (picked.canceled) return;
    const assets = picked.assets.slice(0, remaining);
    if (assets.some(asset => (asset.mimeType && !photoTypes.includes(asset.mimeType)) || asset.fileSize > photoSizeLimit)) {
      throw new Error('Scegli immagini JPEG, PNG o WebP fino a 5 MB ciascuna.');
    }
    setPickedPhotos(previous => [...previous, ...assets]);
  }

  async function saveListing() {
    if (!contentAuthorized) throw new Error('Autorizza la pubblicazione di foto e testi per continuare.');
    const value = listingInput(form);
    let id = editing?.id;
    let uploaded = editing?.uploaded || 0;
    if (id) {
      await result(db.rpc('edit_listing', {
        listing_uuid: id, new_title: value.title, new_description: value.description,
        new_price: value.price_cents, new_category: value.category, new_city: value.city, new_kind: value.kind,
      }));
    } else {
      const row = await result(db.from('listings').insert({ ...value, seller_id: user }).select('id').single());
      id = row.id;
      setEditing({ id, uploaded: 0 });
    }
    for (const asset of pickedPhotos) {
      const response = await fetch(asset.uri);
      if (!response.ok) throw new Error('Impossibile leggere la foto selezionata.');
      const bytes = await response.arrayBuffer();
      const contentType = photoContentType(bytes);
      if (!contentType || bytes.byteLength > photoSizeLimit) {
        throw new Error('Scegli immagini JPEG, PNG o WebP fino a 5 MB ciascuna.');
      }
      await result(db.storage.from('listing-photos').upload(id + '/' + (uploaded + 1),
        bytes, { contentType }));
      uploaded += 1;
      setEditing({ id, uploaded });
      setPickedPhotos(previous => previous.slice(1));
    }
    await result(db.rpc('set_listing_fair_days', {
      listing_uuid: id, selections: pickedFairDays.map(({ fair_id, day }) => ({ fair_id, day })),
      enable_pickup: fairPickup,
    }));
    if (socialConsent) {
      await result(db.from('listing_social_consents').upsert({ listing_id: id }, { ignoreDuplicates: true }));
    } else {
      await result(db.from('listing_social_consents').delete().eq('listing_id', id));
    }
    const status = await result(db.rpc('submit_market_listing', {
      listing_uuid: id, authorization_version: listingAuthorizationVersion,
    }));
    setForm(emptyListing);
    setContentAuthorized(false);
    setEditing(null);
    setPickedPhotos([]);
    setSocialConsent(false);
    setPickedFairDays([]);
    setFairPickup(false);
    setNotice(status === 'active' ? 'Annuncio pubblicato.' : 'Annuncio salvato. I controlli automatici non ne consentono ancora la pubblicazione.');
  }

  async function edit(item) {
    setForm({ title: item.title, description: item.description, city: item.city,
      price: (item.price_cents / 100).toFixed(2), category: item.category, kind: item.kind });
    const [photos, consent, fairs] = await Promise.all([
      result(db.storage.from('listing-photos').list(item.id, { limit: 6 })),
      result(db.from('listing_social_consents').select('listing_id').eq('listing_id', item.id).maybeSingle()),
      listingFairDays(item.id),
    ]);
    setContentAuthorized(false);
    setSocialConsent(Boolean(consent));
    setPickedFairDays(fairs);
    setFairPickup(fairs.some(fair => fair.pickup));
    const lastSlot = Math.max(0, ...photos.filter(photo => photo.id).map(photo => Number(photo.name) || 0));
    setEditing({ id: item.id, uploaded: lastSlot });
    setPickedPhotos([]);
    go('Vendi');
  }

  const requireProfile = () => <View style={s.card}><Text>Accedi e completa il profilo per continuare.</Text>
    <Button label="Apri il profilo" onPress={() => go('Profilo')} /></View>;
  const link = (url) => run(() => Linking.openURL(url));
  const fieldFor = (key, label, options) => <Field label={label} value={form[key]}
    onChangeText={value => setForm(previous => ({ ...previous, [key]: value }))} {...options} />;

  return <SafeAreaView style={s.root}>
    <View style={s.header}><View style={s.headerInside}>
      <View style={s.brandLockup}>
        <Image source={require('./assets/market-brand.png')} style={s.brandIcon} accessibilityIgnoresInvertColors />
        <Text accessibilityRole="header" style={s.brand}>EVENTI E FIERE <Text style={s.market}>MARKET</Text></Text>
      </View>
      <Button quiet label={calendarOpen ? "Chiudi calendario" : "Fiere e prenotazioni"} onPress={() => setCalendarOpen(!calendarOpen)} />
    </View></View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
      {notice ? <Text accessibilityLiveRegion="polite" style={s.notice}>{notice}</Text> : null}
      {tab === 'Profilo' && paymentNotice ? <Text accessibilityLiveRegion="polite" style={s.notice}>{paymentNotice}</Text> : null}
      {!db && <Text style={s.notice}>Ambiente di sviluppo. Per attivare account e annunci, configura Supabase.</Text>}
      {calendarOpen ? <FairCalendar Button={Button} styles={s} onOpen={() => link(website + '/#eventi')} /> :
        tab === 'Profilo' && adminOpen && canAdmin ? <AdminPanel Button={Button} Field={Field} styles={s}
        run={run} busy={busy} photosFor={photosFor} onClose={() => setAdminOpen(false)} /> : detail ? <>
        <Button quiet label={storefront ? "Torna alla vetrina" : "Torna agli annunci"} onPress={() => setDetail(null)} />
        <Text style={s.hero}>{detail.title}</Text>
        <ListingFairDetails key={detail.id} listing={detail.id} styles={s} />
        <Text style={s.price}>{euro.format(detail.price_cents / 100)}</Text>
        <Text style={s.meta}>{kinds[detail.kind]} · {detail.category} · {detail.city}</Text>
        <ScrollView horizontal>{detailPhotos.map(uri => <Image key={uri} source={{ uri }} style={s.detailImage} />)}</ScrollView>
        <Text style={s.copy}>{detail.description}</Text>
        <View style={s.row}>
          <Button quiet disabled={busy} label="Vetrina del venditore" onPress={() => run(() => openStorefront(detail.seller_id))} />
          {(Platform.OS === 'web' || publicMarketOrigin) && <Button quiet disabled={busy}
            label="Condividi annuncio" onPress={() => run(() => shareListing(detail))} />}
        </View>
        {profile ? <>
          {detail.seller_id !== user && <>
            <Button disabled={busy} label="Scrivi al venditore" onPress={() => run(async () => {
              const id = await result(db.rpc('start_conversation', { listing_uuid: detail.id }));
              await openConversation(id, detail.seller_id, detail.kind, detail.id, user);
              setDetail(null);
              setTab('Chat');
            })} />
            <Button quiet disabled={busy} label="Blocca venditore" onPress={() => run(async () => {
              await result(db.from('user_blocks').insert({ blocked_id: detail.seller_id }));
              setNotice('Venditore bloccato per i nuovi messaggi.');
            })} />
          </>}
          <Button quiet disabled={busy} label={tab === 'Preferiti' ? 'Rimuovi dai preferiti' : 'Aggiungi ai preferiti'}
            onPress={() => run(async () => {
              if (tab === 'Preferiti') {
                await result(db.from('favorites').delete().eq('user_id', user).eq('listing_id', detail.id));
                await loadFavorites();
                setDetail(null);
              } else {
                await result(db.from('favorites').upsert({ user_id: user, listing_id: detail.id }, { ignoreDuplicates: true }));
                setNotice('Annuncio aggiunto ai preferiti.');
              }
            })} />
          {sandboxCheckoutAvailable && detail.seller_id !== user && detail.kind !== 'wanted' && detail.price_cents > 0 &&
            <SandboxCheckout key={detail.id} listing={detail.id} onNativeCheckoutOpened={showOrdersAfterNativeCheckout}
              Button={Button} Choices={Choices} Field={Field} styles={s} run={run} busy={busy} />}
          <Field label="Motivo della segnalazione" value={report} onChangeText={setReport} maxLength={500} />
          {detail.seller_id !== user && <Button quiet disabled={busy || report.trim().length < 5} label="Segnala venditore"
            onPress={() => run(async () => {
              await result(db.from('reports').insert({ reported_user_id: detail.seller_id, reason: report.trim() }));
              setReport('');
              setNotice('Segnalazione inviata.');
            })} />}
          <Button quiet disabled={busy || report.trim().length < 5} label="Segnala annuncio"
            onPress={() => run(async () => {
              await result(db.from('reports').insert({ listing_id: detail.id, reason: report.trim() }));
              setReport('');
              setNotice('Segnalazione inviata.');
            })} />
        </> : requireProfile()}
      </> : storefront ? <>
        <Button quiet label="Torna al catalogo" onPress={() => go('Home')} />
        <Text style={s.hero}>{storefront.seller.display_name}</Text>
        <Text>{storefront.seller.seller_type === 'professional' ? 'Venditore professionale' : 'Venditore privato'}</Text>
        {storefront.verified && <Text style={s.label}>Espositore verificato Eventi e Fiere</Text>}
        {storefront.listings.map(item => <Listing key={item.id} item={item} onOpen={() => openListing(item)} />)}
      </> : tab === 'Home' ? <>
        <View style={s.heroPanel}><Text style={s.hero}>Il mercatino che non chiude mai.</Text>
          <Text style={s.copy}>Compra, vendi e scopri le prossime fiere.</Text></View>
        <View style={s.card}>
          <Field label="Cerca per titolo" value={filters.q} maxLength={80}
            onChangeText={q => setFilters({ ...filters, q })} placeholder="Cosa stai cercando?" />
          <Field label="Città" value={filters.city} maxLength={100} onChangeText={city => setFilters({ ...filters, city })} />
          <View style={s.priceFilters}>
            <Field label="Prezzo minimo (€)" keyboardType="decimal-pad" value={filters.min} onChangeText={min => setFilters({ ...filters, min })} />
            <Field label="Prezzo massimo (€)" keyboardType="decimal-pad" value={filters.max} onChangeText={max => setFilters({ ...filters, max })} />
          </View>
          <Choices values={Object.fromEntries(['', ...categories].map(category => [category, category || 'Tutte']))}
            value={filters.category} onChange={category => setFilters({ ...filters, category })} />
          <Button disabled={busy || !db} label="Cerca annunci" onPress={() => run(() => catalogPage(filters, 0))} />
        </View>
        <Text style={s.heading}>Annunci</Text>
        {catalog.map(item => <Listing key={item.id} item={item} onOpen={() => openListing(item)} />)}
        {db && !busy && !catalog.length && <Text>Nessun annuncio corrispondente.</Text>}
        {more && <Button quiet disabled={busy} label="Altri annunci" onPress={() => run(() => catalogPage(applied, catalog.length))} />}
        <Button quiet label="Visita il marketplace storico" onPress={() => link(oldMarket)} />
      </> : tab === 'Vendi' ? <>
        <Text style={s.hero}>{editing ? 'Modifica annuncio' : 'Pubblica gratuitamente'}</Text>
        {!profile ? requireProfile() : <View style={s.card}>
          <Choices values={kinds} value={form.kind} onChange={kind => setForm({ ...form, kind })} />
          {fieldFor('title', 'Titolo', { maxLength: 120 })}
          {fieldFor('description', 'Descrizione', { maxLength: 5000, multiline: true })}
          {fieldFor('city', 'Città', { maxLength: 100 })}
          {fieldFor('price', form.kind === 'wanted' ? 'Budget (€)' : 'Prezzo (€)', { keyboardType: 'decimal-pad' })}
          <Choices values={Object.fromEntries(categories.map(category => [category, category]))} value={form.category}
            onChange={category => setForm({ ...form, category })} />
          <View style={s.row}>{pickedPhotos.map((asset, index) => <Pressable key={index} disabled={busy}
            accessibilityRole="button" accessibilityLabel={'Rimuovi foto ' + (index + 1)}
            onPress={() => setPickedPhotos(previous => previous.filter((_, position) => position !== index))}>
            <Image source={{ uri: asset.uri }} style={s.thumbnail} />
          </Pressable>)}</View>
          {(!editing || editing.uploaded < 6) && <Button quiet disabled={busy || pickedPhotos.length + (editing?.uploaded || 0) >= 6}
            label="Aggiungi foto" onPress={() => run(choosePhotos)} />}
          <ListingFairs picked={pickedFairDays} onPick={setPickedFairDays} pickup={fairPickup}
            onPickup={setFairPickup} styles={s} Button={Button} busy={busy} />
          <Button quiet disabled={busy} label={socialConsent ? 'Consenso social concesso · revoca' : 'Consenti la promozione sui social'}
            onPress={() => setSocialConsent(!socialConsent)} />
          <Text>Dichiaro di avere i diritti sui testi e sulle foto. Autorizzo Eventi e Fiere a mostrare questi contenuti nel marketplace, anche sul web, finché l’annuncio è visibile. La promozione sui social richiede una scelta separata.</Text>
          <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: contentAuthorized, disabled: busy }}
            style={[s.button, s.quiet, busy && s.disabled]} disabled={busy} onPress={() => setContentAuthorized(value => !value)}>
            <Text style={s.quietText}>{contentAuthorized ? '☑' : '☐'} Autorizzo la pubblicazione di foto e testi</Text>
          </Pressable>
          <Button disabled={busy || !contentAuthorized} label="Pubblica annuncio" onPress={() => run(saveListing)} />
          {editing && <Button quiet disabled={busy} label="Inizia un nuovo annuncio" onPress={() => {
            setEditing(null); setForm(emptyListing); setPickedPhotos([]); setSocialConsent(false);
            setContentAuthorized(false);
            setPickedFairDays([]); setFairPickup(false);
          }} />}
        </View>}
      </> : tab === 'Preferiti' ? <>
        <Text style={s.hero}>Preferiti</Text>
        {!profile ? requireProfile() : favorites.length ?
          favorites.map(item => <Listing item={item} key={item.id} onOpen={() => openListing(item)} />) :
          <Text>Salva qui gli annunci che vuoi ritrovare.</Text>}
      </> : tab === 'Chat' ? <>
        <Text style={s.hero}>Chat</Text>
        <Text>Non inviare codici, dati bancari o pagamenti fuori dalla piattaforma.</Text>
        {!profile ? requireProfile() : conversation ? <>
          <Button quiet label="Tutte le conversazioni" onPress={() => go('Chat')} />
          <Button quiet label="Aggiorna messaggi" disabled={busy}
            onPress={() => run(() => openConversation(conversation.id, conversation.recipient, conversation.kind, conversation.listing, conversation.buyer))} />
          {conversation.kind && conversation.kind !== 'wanted' && <Offers key={conversation.id} conversation={conversation}
            user={user} onNativeCheckoutOpened={showOrdersAfterNativeCheckout} Button={Button} Field={Field} Choices={Choices} styles={s} run={run} busy={busy} />}
          {messages.map(item => <View key={item.id} style={s.card}>
            <Text style={s.meta}>{item.sender_id === user ? 'Tu' : 'Interlocutore'}</Text>
            <Text>{item.body}</Text>
          </View>)}
          <Field label="Scrivi un messaggio" value={message} onChangeText={setMessage} maxLength={2000} multiline />
          <Button disabled={busy || !message.trim()} label="Invia" onPress={() => run(async () => {
            await result(db.rpc('send_message', { conversation_uuid: conversation.id, message_body: message }));
            setMessage('');
            await openConversation(conversation.id, conversation.recipient, conversation.kind, conversation.listing, conversation.buyer);
          })} />
        </> : conversations.length ? conversations.map(item => <Button quiet key={item.id}
          label={item.listings?.title || 'Conversazione'} disabled={busy}
          onPress={() => run(() => openConversation(item.id, item.buyer_id === user ? item.seller_id : item.buyer_id, item.listings?.kind, item.listing_id, item.buyer_id))} />)
          : <Text>Apri un annuncio per contattare il venditore.</Text>}
      </> : <>
        <Text style={s.hero}>Profilo</Text>
        <Button quiet label="Informativa privacy" onPress={() => link("https://eventiefiere.com/privacy-market")} />
        {(!session || mode === 'newPassword') ? <View style={s.card}>
          {mode !== 'newPassword' && <Field label="Email" value={email} onChangeText={setEmail}
            keyboardType="email-address" autoCapitalize="none" />}
          {mode !== 'recover' && <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry />}
          <Button disabled={busy || !db} label={{ login: 'Accedi', register: 'Registrati', recover: 'Invia link di recupero',
            newPassword: 'Salva nuova password' }[mode]} onPress={() => run(submitAccount)} />
          {mode !== 'newPassword' && <Choices values={{ login: 'Accedi', register: 'Crea account', recover: 'Password dimenticata' }}
            value={mode} onChange={setMode} />}
        </View> : <>
          <View style={s.card}>
            {founder && <Text style={s.heading}>Venditore Fondatore · {founder}</Text>}
            {canAdmin && <Button quiet disabled={busy} label="Amministrazione" onPress={() => setAdminOpen(true)} />}
            <Text selectable style={s.meta}>ID profilo: {user}</Text>
            <Field label="Nome pubblico" value={displayName} onChangeText={setDisplayName} maxLength={80} />
            <Choices values={{ private: 'Privato', professional: 'Professionale' }} value={sellerType} onChange={setSellerType} />
            <Button disabled={busy} label="Salva profilo" onPress={() => run(saveProfile)} />
            <Button quiet disabled={busy} label="Esci" onPress={() => run(async () => {
              await result(db.auth.signOut()); setMode('login'); setDetail(null);
            })} />
          </View>
          {restriction && restriction.user === user && <View style={s.card}>
            <Text style={s.heading}>Account limitato</Text>
            <Text selectable>{restriction.reason}</Text>
            <Text>Puoi consultare lo storico e gestire le richieste privacy. Nuovi annunci, messaggi, offerte e ordini sono sospesi.</Text>
          </View>}
          <PrivacyRequests key={user} user={user} Button={Button} Field={Field} styles={s} run={run}
            busy={busy} setNotice={setNotice} onDeleted={async () => {
              // The server has already confirmed hard deletion. Clear local
              // session and any personal information that was on screen.
              await db.auth.signOut({ scope: 'local' }).catch(() => {});
              setSession(null); setMode('login'); setEmail(''); setPassword('');
              setDisplayName(''); setSellerType('private'); setDetail(null);
              setDetailPhotos([]); setStorefront(null); setReport('');
              setPaymentNotice(''); setReturnedFromCheckout(false);
              setNotice('Account eliminato definitivamente.');
            }} />
          {profile && <>
            <ReportHistory key={user + ':reports'} user={user} Button={Button} styles={s} run={run} busy={busy} />
            {sandboxCheckoutAvailable && <SandboxOrders key={user} user={user} returnedFromCheckout={returnedFromCheckout}
              onReturnChecked={finishCheckoutReturn} Button={Button} Choices={Choices} Field={Field} styles={s} run={run} busy={busy} />}
            <Text style={s.heading}>I tuoi annunci</Text>
            <Button quiet label="Aggiorna i tuoi annunci" disabled={busy} onPress={() => run(loadOwn)} />
            {own.map(item => <View style={s.card} key={item.id}>
              <Text style={s.heading}>{item.title}</Text><Text>{states[item.status]}</Text>
              {sandboxShippingAvailable && ['sale', 'lot'].includes(item.kind) &&
                ['pending', 'active', 'rejected'].includes(item.status) &&
                <SandboxPackageEditor listingId={item.id} Button={Button} Field={Field} styles={s} run={run} busy={busy} />}

              {['pending', 'active', 'rejected'].includes(item.status) && <View style={s.row}>
                <Button quiet label="Modifica" disabled={busy} onPress={() => run(() => edit(item))} />
                {item.status === 'active' && <Button quiet label="Segna venduto" disabled={busy} onPress={() => run(async () => {
                  await result(db.rpc('close_listing', { listing_uuid: item.id, final_status: 'sold' })); await loadOwn();
                })} />}
                <Button quiet label="Ritira annuncio" disabled={busy} onPress={() => run(async () => {
                  await result(db.rpc('close_listing', { listing_uuid: item.id, final_status: 'withdrawn' })); await loadOwn();
                })} />
              </View>}
            </View>)}
          </>}
        </>}
      </>}
      {busy && <Text accessibilityLiveRegion="polite" style={s.meta}>Operazione in corso…</Text>}
    </ScrollView>
    <View accessibilityRole="tablist" style={s.nav}>{tabs.map(name => <Pressable key={name} accessibilityRole="tab"
      aria-selected={tab === name} accessibilityState={{ selected: tab === name }} onPress={() => go(name)} style={[s.navTab, name === 'Vendi' && s.sell]}>
      <Text style={name === 'Vendi' ? s.buttonText : tab === name ? s.selected : s.quietText}>{name}</Text>
    </Pressable>)}</View>
  </SafeAreaView>;
}

export default function App() {
  return <SafeAreaProvider><Marketplace /></SafeAreaProvider>;
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#faf7f5' },
  header: { backgroundColor: '#fff', borderBottomWidth: 1, borderColor: '#eaddd8' },
  headerInside: { width: '100%', maxWidth: 900, alignSelf: 'center', padding: 14, gap: 8,
    flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' },
  brandLockup: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandIcon: { width: 35, height: 35, borderRadius: 9 },
  brand: { color: red, fontSize: 19, fontWeight: '900' },
  market: { color: '#28201f' },
  body: { padding: 16, paddingBottom: 32, gap: 16, width: '100%', maxWidth: 900, alignSelf: 'center' },
  heroPanel: { padding: 24, gap: 10, borderRadius: 22, backgroundColor: '#f7e5df' },
  hero: { fontSize: 37, fontWeight: '900', color: '#221719' },
  copy: { fontSize: 16, lineHeight: 24, color: '#3e3130' },
  heading: { fontSize: 20, fontWeight: '800', color: '#221719' },
  price: { color: red, fontSize: 23, fontWeight: '800' },
  meta: { color: '#695a59', fontSize: 13 },
  field: { gap: 5, flexGrow: 1 },
  label: { color: '#35292a', fontWeight: '700' },
  input: { padding: 12, borderWidth: 1, borderColor: '#cbbab6', borderRadius: 10, minHeight: 46, color: '#221719' },
  priceFilters: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: 13, paddingVertical: 11, borderRadius: 22, backgroundColor: '#f4eeeb' },
  chipSelected: { backgroundColor: red },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#eaded9', padding: 16, borderRadius: 16, gap: 12 },
  stack: { gap: 7 },
  cardImage: { width: '100%', height: 224, borderRadius: 12, backgroundColor: '#f4eeeb' },
  detailImage: { width: 240, height: 224, marginRight: 10, borderRadius: 12 },
  thumbnail: { width: 75, height: 75, borderRadius: 8 },
  notice: { color: '#491e24', padding: 14, borderRadius: 12, backgroundColor: '#fae5e8' },
  button: { minHeight: 44, paddingHorizontal: 14, paddingVertical: 11, alignItems: 'center',
    justifyContent: 'center', backgroundColor: red, borderRadius: 12 },
  quiet: { backgroundColor: '#f4eeeb' },
  buttonText: { color: 'white', fontWeight: '800' },
  quietText: { color: '#302526', fontWeight: '700' },
  disabled: { opacity: 0.55 },
  nav: { padding: 8, gap: 3, backgroundColor: '#fff', borderTopWidth: 1,
    borderColor: '#eaddd8', flexDirection: 'row', width: '100%', justifyContent: 'center' },
  navTab: { minHeight: 44, flex: 1, maxWidth: 170, justifyContent: 'center', alignItems: 'center' },
  sell: { borderRadius: 12, backgroundColor: red },
  selected: { color: red, fontWeight: '900' },
});
