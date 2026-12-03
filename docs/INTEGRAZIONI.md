# Integrazioni e abilitazioni

## Pagamenti

| Fornitore | Funzioni da valutare | Prima verifica in Italia |
| --- | --- | --- |
| Stripe Connect | Checkout ospitato, onboarding, addebiti e trasferimenti separati, rimborsi e storni | Confermare piattaforma italiana, responsabilità per saldi negativi e contestazioni, tempistiche e tariffa effettiva. |
| Mangopay | Wallet gestiti dal fornitore, KYC/KYB, payout e ambienti sandbox | Chiedere preventivo, termini per wallet e versamenti, tempi KYC e accordo sul ruolo della piattaforma. |

Fonti: [Stripe Connect](https://docs.stripe.com/connect/separate-charges-and-transfers), [Rimborsi e storni Stripe](https://docs.stripe.com/api/transfer_reversals), [Wallet Mangopay](https://docs.mangopay.com/guides/e-wallet-system), [Sandbox Mangopay](https://docs.mangopay.com/testing).

`backend/payments/stripe-sandbox.mjs` prepara una sessione Checkout esclusivamente con chiavi di test, calcola il totale e verifica la firma delle notifiche. Le verifiche attuali usano risposte simulate del provider. Per collegarlo a HTTP, risolvere l'ordine e gli importi nel database, autenticare l'acquirente e riservare atomicamente l'articolo. Registrare gli ID eventi in modo univoco nella transazione che aggiorna lo stato. Il reindirizzamento del browser non è prova di pagamento. Testare checkout, eventi duplicati/fuori ordine, scadenze, ricezione, reclami, rimborsi e trasferimenti con un account di test.

## Spedizioni

| Candidato | Evidenza | Collaudo richiesto |
| --- | --- | --- |
| Sendcloud | API di creazione spedizione e punti di ritiro, operatività dall'Italia, tariffe interrogabili | Verificare disponibilità contrattuale di Poste, InPost, BRT e GLS, QR, ritorni e assicurazione; BRT può richiedere attivazione. |
| ShippyPro | Tariffe da contratti, etichette multi-corriere e tracking | Confrontare contratti esistenti, punti di ritiro, costi ed SLA applicabili ai volumi attesi. |
| Packlink PRO | Candidato per comparazione di prezzi | Chiedere accesso di sviluppo, limiti API, tariffe e corrieri effettivamente supportati. |

Fonti: [Sendcloud Italia](https://support.sendcloud.com/hc/it/articles/360024967012-Documentazione-API), [Tariffe Sendcloud](https://www.sendcloud.com/pricing/), [Tariffe per corriere](https://support.sendcloud.com/hc/en-gb/articles/18921311800465-How-to-view-shipping-and-return-prices-per-carrier-in-the-panel), [ShippyPro API](https://www.shippypro.com/en/api), [Packlink PRO](https://pro.packlink.it/).

Richiedere preventivi per le stesse tratte e fasce di peso, includendo supplementi, IVA quando applicabile, ritiro, reso, smarrimento e danno. Il ritiro a mano e in fiera è un flusso distinto con luogo, fascia oraria e conferma esplicita.

## Social

La coda SQL accetta solo annunci attivi e con consenso. Il claim è riservato al ruolo di servizio e ricontrolla lo stato prima di consegnare un lavoro. Prima di ogni pubblicazione ricontrollare il consenso, applicare quote, regole editoriali e finestre per canale, e riconciliare gli ID esterni in caso di timeout. I nuovi scenari Make devono essere separati dagli scenari già attivi.

Il renderer locale produce MP4 H.264 verticale. Eseguire `node scripts/promo-video.mjs manifest.json video.mp4` con FFmpeg e drawtext. Il manifesto accetta `status`, `socialConsent`, `expiresAt` facoltativo, `title`, `priceCents`, `logo`, `photos` e, facoltativamente, `music` con `musicLicenseConfirmed`. Usare un'opera autorizzata per gli specifici canali del progetto.

Richiedere account e autorizzazioni per Meta, TikTok Content Posting API e YouTube Data API prima di collegare la pubblicazione. Conservare segreti e credenziali esclusivamente lato server.

## IA

Predisporre elaborazione solo su richiesta, upload minimizzati, limiti giornalieri e revoca delle chiavi. Restituire campi strutturati modificabili e indicare quando i dettagli visivi o il prezzo sono incerti. Per le immagini duplicate, eseguire hash di contenuto e confronto percettivo in una coda di moderazione. I risultati automatici richiedono revisione nei casi dubbi.

## Configurazione checkout di prova

Il backend di prova si avvia con `node backend/payments/server.mjs`, dietro un proxy TLS dedicato. L’ascolto predefinito è su `127.0.0.1:3100`. Se il proxy TLS del servizio di collaudo raggiunge il processo da un container separato, impostare `MARKET_CHECKOUT_HOST=0.0.0.0` e la porta del servizio in `MARKET_CHECKOUT_PORT`. Configurare lato server `MARKET_SUPABASE_URL`, `MARKET_SUPABASE_PUBLISHABLE_KEY`, `MARKET_SUPABASE_SERVICE_KEY`, `MARKET_STRIPE_TEST_KEY`, `MARKET_STRIPE_WEBHOOK_SECRET` e `MARKET_CHECKOUT_RETURN_ORIGIN`. Il webhook Stripe di prova punta a `/webhook`; la richiesta dell'app usa `/checkout`. Il frontend scopre il backend attraverso `EXPO_PUBLIC_SANDBOX_CHECKOUT_URL`. Abilitare `commercial_settings.sandbox_orders_enabled` esclusivamente nel database di collaudo.

Dietro il proxy TLS, `GET /health` indica che il processo risponde. `GET /ready` verifica che il database risponda e che gli ordini sandbox siano abilitati. Prima di collegare la beta, controllare che entrambe le rotte restituiscano HTTP 200 e che `POST /webhook` rifiuti con HTTP 400 una notifica priva di firma. La prova di checkout e del webhook firmato resta distinta dalla verifica di disponibilità. Eseguire `node scripts/check-market-staging.mjs https://BETA https://BACKEND` per verificare insieme disponibilità, ritorno web, origine CORS, autenticazione e rifiuto delle notifiche senza firma.

Per il collaudo distribuito usare un progetto Supabase dedicato con dati sintetici e una sandbox Stripe. Applicare schema e migrazioni al progetto di prova, creare un acquirente e un venditore di collaudo e abilitare gli ordini sandbox. Tenere le credenziali Stripe, la firma webhook e la chiave di servizio Supabase nel backend. La build web usa soltanto l’URL Supabase, la chiave pubblicabile e l’URL di checkout.

Nel Dashboard Stripe della sandbox configurare il webhook HTTPS con gli eventi `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded` e `charge.dispute.created`. Impostare `MARKET_CHECKOUT_RETURN_ORIGIN` sull’origine HTTPS della beta. Verificare che un acquisto con carta di test apra il profilo e che l’ordine passi a pagato dopo la notifica firmata. Provare anche «Riprendi pagamento di prova» dopo un annullamento, usando lo stesso ordine. Registrare nel verbale di collaudo la revisione della build, l’identificativo dell’ordine e l’esito del webhook. Il processo registra gli eventi Stripe con firma valida indicando orario, identificativo, tipo ed esito. `recorded` indica una scrittura accettata o un replay già registrato, `ignored` un evento senza aggiornamento e `retry` un errore temporaneo restituito a Stripe.

Il database congela gli importi e riserva una sola copia dell'articolo, accetta eventi idempotenti dal ruolo di servizio e permette al solo acquirente di confermare la ricezione. Il frontend mostra il totale prima di aprire il checkout di prova. Restano da collaudare account, provider, tracking, rilascio, contestazioni, rimborsi parziali e scadenze/riconciliazioni in condizioni operative. L'adattatore prepara soltanto sessioni di pagamento in sandbox.

Il modulo lato server `backend/shipping/sendcloud.mjs` prepara richieste italiane per preventivi di spedizione multipacco, ricerca punti di ritiro e tracking. I test usano risposte simulate e validano CAP, unità di misura, importi in centesimi e filtraggio dei dati della risposta. Il modulo non richiede la creazione di etichette; disponibilità e preventivi effettivi richiedono un account Sendcloud.

[Shipping Options API](https://sendcloud.dev/api/v3/shipping-options/return-a-list-of-available-shipping-options) · [Service Points API](https://sendcloud.dev/api/v3/service-points/retrieve-a-list-of-service-points) · [Parcel Tracking API](https://sendcloud.dev/api/v3/parcel-tracking/retrieve-tracking-information-for-a-parcel)

L'adattatore `backend/social/make.mjs` prepara i payload per un nuovo webhook Make autenticato, con una chiave per il dedup, un'origine media configurata e i sette selettori editoriali. Restituisce la conferma di ricezione del webhook. Nello scenario dedicato, memorizzare l'identificativo prima della pubblicazione e riconciliare il vero ID del post sul social. I test usano un webhook simulato; gli scenari in produzione richiedono accesso al workspace Make.

Il dispatcher esegue un invio alla volta con `node backend/social/dispatch.mjs instagram` (analogamente per gli altri canali). Richiede `MARKET_MAKE_ENABLED=true`, `MARKET_MAKE_WEBHOOK_URL`, `MARKET_MAKE_API_KEY`, `MARKET_SUPABASE_URL`, `MARKET_SUPABASE_SERVICE_KEY` e `MARKET_PUBLIC_ORIGIN`. Usare un webhook dedicato del marketplace. Il dispatcher ricontrolla annuncio e consenso immediatamente prima dell'invio. Un lavoro inviato diventa `submitted` e richiede riconciliazione successiva con il post effettivo. Gli esiti incerti rimangono da esaminare per prevenire una doppia pubblicazione.

### Presenze in fiera nei video

Il webhook Make del marketplace include `presence.days` e `presence.caption` quando il venditore ha selezionato uno o più appuntamenti. Il testo contiene tutte le giornate visibili, l'indirizzo di Tucano Fiere e l'indicazione del ritiro per le giornate abilitate.

Passare `presence` al manifesto di `scripts/promo-video.mjs` per inserire Codevilla e le prime tre date sul video verticale. Usare `presence.caption` per la didascalia completa. Per il sito ufficiale serve mappare i campi equivalenti dallo scenario Make esistente. Prima dell'attivazione, collaudare un caricamento privato sul canale YouTube autorizzato e il flusso di revisione/consenso richiesto dal connettore TikTok. Conservare gli identificativi distinti di upload e di post effettivamente pubblicato.

[Regole di condivisione TikTok](https://developers.tiktok.com/docs/en/content-sharing-guidelines) · [Upload YouTube](https://developers.google.com/youtube/data/guides/uploading_a_video)

### Preventivi e punti di ritiro nel backend di collaudo

Per attivare le rotte sulla stessa istanza Node del checkout sandbox, impostare `MARKET_SHIPPING_QUOTES_ENABLED=true` e configurare `MARKET_SENDCLOUD_API_KEY` e `MARKET_SENDCLOUD_API_SECRET` solo sul server. L'istanza usa l'origine già configurata per il checkout e richiede un token Supabase di un utente con email confermata.

- `POST /shipping/quotes` accetta `fromPostalCode`, `toPostalCode`, `delivery` (`home` o `pickup`), `servicePointId` per il ritiro e `packages` con `weightGrams`, `lengthCm`, `widthCm` e `heightCm`.
- `POST /shipping/pickup-points` accetta `postal` e l'elenco facoltativo `carriers`.
- Entrambe le risposte restituiscono i risultati in `data`. Per il collaudo è previsto un limite di 30 richieste verificate al minuto per processo, condiviso tra le due rotte.

Con `listingId`, il backend usa CAP di partenza e misure del pacco salvati dal venditore e conserva fino alle prime dieci tariffe per 15 minuti e restituisce un `quoteId` per ciascuna. Il checkout di prova accetta `fulfillment: 'shipping'` e `shippingQuoteId`, verifica acquirente, annuncio, versione del pacco e scadenza e usa l’importo salvato. Lo stesso riferimento di acquisto consente di riprovare la creazione della sessione Stripe dopo un errore temporaneo, mentre un preventivo già usato è associato a un solo ordine.

Il flusso prova il calcolo e il pagamento sandbox. Usare CAP e misure di collaudo. Per una spedizione operativa servono indirizzo di consegna o punto di ritiro verificato, etichette, tracking e resi. Sul solo server di collaudo, programmare `node scripts/prune-shipping-quotes.mjs` con `MARKET_SHIPPING_QUOTE_PRUNE_ENABLED=true` e le credenziali Supabase lato server. Ogni esecuzione elimina al massimo 1.000 preventivi scaduti senza ordine. I preventivi validi e quelli collegati a un ordine vengono conservati.

Per mostrare la scelta Spedizione nel checkout della build di collaudo, impostare `EXPO_PUBLIC_SANDBOX_SHIPPING_ENABLED=true` insieme a `EXPO_PUBLIC_SANDBOX_CHECKOUT_URL`. La stima nell’app supporta un pacco alla volta. Il checkout continua a gestire separatamente il ritiro a mano e a Tucano Fiere.

### Verifica degli account fornitore

Impostare sul server di collaudo le variabili `MARKET_STRIPE_TEST_KEY`, `MARKET_SENDCLOUD_API_KEY` e `MARKET_SENDCLOUD_API_SECRET` tramite un gestore di segreti. Avviare `node scripts/check-market-providers.mjs`. L’opzione `--sendcloud-only` controlla soltanto tariffe a domicilio, punti di ritiro e tariffe del primo punto disponibile. Se è disponibile un codice di tracciamento di prova, impostare `MARKET_SENDCLOUD_TEST_TRACKING_CODE` per includere anche la lettura degli eventi. Il controllo riporta i conteggi e non crea spedizioni o etichette.

Lo script accetta esclusivamente una chiave Stripe `sk_test_`, apre una sessione di test da 17,70 € senza completare il pagamento e richiede a Sendcloud le tariffe a domicilio per un pacco di prova da Codevilla a Roma. La verifica Sendcloud consulta le tariffe del proprio account, senza creare spedizioni. La console riporta solo l’esito e il numero di tariffe. Se manca una credenziale o una verifica non riesce, il comando termina con errore. I due fornitori vengono provati indipendentemente.

### Rimborsi di prova

Il backend accetta `POST /refund` con `orderId` quando `MARKET_SANDBOX_REFUNDS_ENABLED=true`. La richiesta richiede l’amministratore con MFA e una contestazione interna aperta su un ordine di prova. Il server legge importo e pagamento dal database e invia a Stripe solo una richiesta di rimborso integrale. Per mostrare il comando nel pannello della beta impostare anche `EXPO_PUBLIC_SANDBOX_REFUNDS_ENABLED=true` insieme all’URL pubblico del backend di collaudo.

L’ordine passa a rimborsato dopo la ricezione del webhook firmato. In caso di timeout, riprovare dallo stesso ordine entro 23 ore mantiene la stessa chiave di idempotenza Stripe. Superato questo intervallo, verificare l’esito in Stripe prima di ulteriori operazioni. Le contestazioni del gestore, gli importi parziali e i pagamenti live seguono flussi distinti.
