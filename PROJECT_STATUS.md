# Eventi e Fiere Market

## Base e isolamento

- Base verificata: ramo `eventiefiere-market-v3`, commit `106262f0`.
- Expo/React Native con cinque schede e migrazione iniziale PostgreSQL/Supabase.
- Il sito ufficiale, il marketplace storico e l'endpoint WooCommerce Store pubblico hanno risposto con HTTP 200. Verifica eseguita in sola lettura.
- Individuate chiavi WooCommerce nel codice storico. Revocare e sostituire le chiavi in WooCommerce, verificando prima quali integrazioni le usano. Il commit di rimozione non ritira le copie storiche.
- Applicare le migrazioni esclusivamente a un progetto Supabase di sviluppo dedicato. Usare configurazioni separate per sviluppo, beta e produzione.

## Piano tecnico

1. Catalogo e account. Autenticazione Supabase, profilo, ricerca paginata, preferiti, annunci, fotografie, moderazione e regole di accesso per identità e proprietà.
2. Relazioni. Chat, offerte, blocchi, segnalazioni e recensioni vincolate a una vendita. Moderazione e amministrazione server-side con MFA e registri.
3. Vendite protette. Comparare provider per marketplace in Italia. Validare onboarding, disponibilità fondi, rimborsi e contestazioni. Usare webhook firmati, idempotenza e ordini con importi fissati in centesimi.
4. Spedizioni. Validare tariffe e servizi su contratti e API effettivi. Modellare locker, punto di ritiro, consegna a mano e in fiera; collaudare etichette, tracking e resi in sandbox.
5. Promozioni. Avvio dei 90 giorni su data ufficiale, durata prorogabile, quote per espositori con presenza verificata, listino e primi 500 fondatori. Verifica acquisti digitali per gli store.
6. IA e social. Dati del venditore modificabili, quote e controlli media. Separare i nuovi webhook Make dagli scenari in uso; integrare TikTok e YouTube dopo verifica delle autorizzazioni e dei diritti musicali.
7. Collaudo e lancio. Build su dispositivi reali, PWA, beta, materiali store, dati analitici reali, privacy e conformità. Raccogliere annunci degli espositori prima della campagna nazionale.

## Abilitazioni esterne da verificare

Progetto Supabase di sviluppo e distribuzione email, Expo/EAS, account store, sandbox pagamenti e spedizioni, scenari Make e account social. Le valutazioni GDPR, DSA, DAC7, sicurezza prodotti, recesso e fiscalità richiedono validazione professionale prima del lancio.

## Incremento 1

- Expo aggiornato da SDK 51 a 58. Installazione npm riproducibile con lockfile. Cache Expo e dipendenze rimosse dalla versione corrente.
- Client WooCommerce storico migrato verso l'endpoint Store pubblico. Chiavi privilegiate rimosse dai sorgenti correnti.
- Catalogo paginato, filtri per titolo, città, categoria e prezzo, iscrizione e recupero con Supabase, profilo privato/professionale, annunci Vendo/Cerco/Lotto, invio in moderazione, foto, modifica, ritiro e segnatura venduto. Preferiti, chat con aggiornamento manuale, blocco e segnalazione annunci.
- SQL e interfaccia amministrativa per TOTP, moderazione, segnalazioni, prezzi, quote, data di lancio, conteggi reali e log. Registrazione del fondatore alla prima approvazione dopo il lancio, fino a 500. Il calcolo dell'idoneità espositore usa presenze già verificate e registrate.
- Test PostgreSQL integrato per isolamento tra utenti e AAL2. Export PWA e JavaScript per Android e iOS. I bundle JavaScript non costituiscono build firmate.

## Lavoro ancora aperto

- Verificare autenticazione, redirect, Storage e pannello con un ambiente Supabase effettivo. Applicare controlli contenuti a foto e annunci, gestione reclami e amministrazione completa. Restano geolocalizzazione, sottocategorie gestibili, push, verifica telefono, vetrine, recensioni, ordini e sincronizzazione eventi.
- Le impostazioni commerciali sono persistite e modificabili. Erogazione delle promozioni, addebiti, abbonamenti, quote consumabili e pagamenti degli store sono da integrare.
- Preventivare e collaudare pagamenti e spedizioni. Nessun movimento di denaro è attivo.
- IA, automazioni di pubblicazione, video promozionali, collegamenti Make, statistiche visite/conversioni/ricavi, procedure privacy, materiali di lancio, test fisici e pubblicazione sugli store sono ancora aperti.

## Incremento 2

- Chat con offerte, controfferte, accettazione, rifiuto e ritiro. Autorizzazioni e concorrenza protette tramite RLS, blocco delle righe e unicità dell'offerta aperta.
- Vetrine venditore, link condivisibili, segnalazione del venditore, richieste privacy e consenso esplicito alla promozione social.
- Coda SQL per canale, con controllo dello stato e del consenso al momento del claim. Renderer verticale FFmpeg collaudato con video MP4 H.264 da 1080 × 1920. Programmazione editoriale e pubblicazione esterna da integrare.
- Ordini di prova con blocco dell'articolo, preventivo, ritiro a mano o in fiera, checkout Stripe di test, verifica firme, idempotenza, ricezione e registrazione di alcuni eventi di rimborso o contestazione. DB e provider simulato verificati. Servizio di prova e pagamenti disabilitati nella preview. Rilascio fondi, spedizioni, storico utente e connessione a Stripe effettiva restano aperti.
- Icona ufficiale EF recuperata dal manifest web di Eventi e Fiere. Beta isolata con propri identificativi e schema URL. Il nuovo identificativo iOS di produzione è provvisorio fino al controllo su App Store Connect. Android di produzione mantiene l'identificativo esistente.
- Verificati in Chromium navigazione e avvio offline della PWA a 390 e 1280 pixel. L'audit npm di produzione segnala tre voci moderate, ricondotte alla catena Expo/fingerprint/minimatch, senza voci elevate o critiche. Il ramo del pacchetto incluso in Expo non ha disponibile la versione corretta proposta.
- Tentato avvio dello stack Supabase completo in Docker. Il daemon ha esaurito lo spazio durante la registrazione delle immagini. I test SQL usano PostgreSQL integrato con schemi Auth/Storage simulati. Verifiche API Auth, Storage, OTP e flussi Stripe devono essere ripetute con servizi effettivi.
- Schede fornitori, bozza per la revisione legale e piano di lancio in `docs/`. QR definitivo, locandine di distribuzione e screenshot store richiedono un indirizzo stabile e build beta.
