# Eventi e Fiere Market

## Ambiente e base tecnica

- Ramo `eventiefiere-market-v3`, base `106262f0`. Lavoro isolato dal sito ufficiale, dal vecchio marketplace e dagli scenari Make esistenti.
- Il sito ufficiale, il marketplace storico e l'endpoint WooCommerce Store pubblico hanno risposto con HTTP 200 in sola lettura. Il nuovo client usa l'endpoint Store pubblico per i riferimenti storici.
- Expo aggiornato da SDK 51 a 58. Installazione npm con lockfile. Icona ufficiale EF estratta dal manifest web di Eventi e Fiere.
- Credenziali WooCommerce individuate nella cronologia. I riferimenti sono stati rimossi dai sorgenti correnti. Il titolare deve revocarle e sostituirle verificando le integrazioni che le usano. Dopo la revoca, valutare con il titolare l'eventuale riscrittura coordinata della cronologia e delle copie.

## Realizzato

| Area | Stato |
| --- | --- |
| App, web e PWA | Interfaccia italiana con Home, Preferiti, Vendi, Chat, Profilo e accesso al calendario ufficiale. Catalogo paginato con filtri titolo, città, categoria e prezzo. Avvio della struttura web offline. |
| Account | Registrazione, login e recupero via Supabase, profilo privato/professionale, vetrina e richieste di esportazione o eliminazione. L’utente può seguire lo stato delle richieste. L’amministrazione con MFA può prenderle in carico e registrare l’esito, con audit. Consegna dei dati ed eliminazione effettiva restano operazioni riservate da validare prima del lancio. |
| Annunci | Vendo/Cerco/Lotto, foto, modifica con rientro in moderazione, ritiro e segnatura venduto, condivisione, preferiti, segnalazioni e blocco dei messaggi. |
| Chat | Accesso limitato ai partecipanti, aggiornamento manuale, regola contro link esterni, rate limit, offerte e controfferte. |
| Admin | TOTP obbligatorio per i privilegi, moderazione con anteprima foto, segnalazioni, prezzi, quote, data di lancio, conteggi reali e log. Registrazione manuale della partecipazione effettiva, profilo espositore verificato e idoneità calcolata sui giorni configurati. |
| Regole promozionali | Lancio disattivato finché manca una data ufficiale, finestra iniziale di 90 giorni prorogabile, validità espositore di 30 giorni configurabile, listino e quote. Le assegnazioni gratuite sono registrate e soggette a verifica e consumo della quota nel database. Fondatore alla prima approvazione dopo il lancio, fino a 500. |
| Checkout di prova | Ordini con riserva e importi congelati, riepilogo, ritiro a mano o in fiera, checkout Stripe di test, verifica firme, idempotenza, cronologia con titolo conservato, conferma ricezione e recensioni di prova riservate ai partecipanti. L’acquirente può riprendere dal profilo un pagamento in attesa usando la prenotazione originale. Le prenotazioni più vecchie di 23 ore richiedono verifica prima di riaprire il pagamento. Il frontend e il DB richiedono attivazione sandbox esplicita. |
| Social | Consenso vendita per annuncio, coda SQL per canale, filtro di stato e consenso al claim, selettori per le sette rubriche, adattatore webhook Make disabilitato di default e renderer H.264 1080 × 1920 con logo, foto, testo, prezzo, transizioni e musica opzionale autorizzata. |
| Lancio e documenti | Generatore QR e locandina A4, materiali social e inviti, copy per gli store, confronto preliminare fornitori e bozze da validare. |
| Build | Profili EAS e dispositivi iPad abilitati. Prebuild ed export JS per Android e iOS verificati. La beta ha identificativi e schema URL separati. La produzione mantiene l'identificativo Android esistente e assegna un identificativo iOS provvisorio, da verificare su App Store Connect. |

## Calendario e ritiro a Codevilla

- Il calendario dell’app usa gli appuntamenti ufficiali di Eventi e Fiere e mostra luogo, date e orari. Il file pubblico viene riletto senza richiedere una nuova installazione.
- L’espositore seleziona più fiere e giornate per lo stesso annuncio, anche oltre dieci, e può offrire il ritiro nelle date scelte a Tucano Fiere, Strada Provinciale 1 n. 38, Codevilla (PV). Il checkout verifica la disponibilità lato server e registra la data nell’ordine.
- I payload Make del marketplace includono le presenze pubblicate, l’indirizzo e le giornate di ritiro. Per i canali reali va collegato lo scenario autorizzato; il percorso Facebook e Instagram del sito ufficiale rimane operativo.
- Il task settimanale aggiorna il calendario dal sito ufficiale ogni lunedì mattina. Il database di collaudo si sincronizza con `scripts/publish-fair-calendar.mjs` quando sono configurate le credenziali autorizzate e `MARKET_FAIR_SYNC_ENABLED=true`. La migrazione 015 contiene le date iniziali rilevate il 3 dicembre 2026.

## Antifrode e preventivi di spedizione

- La migrazione 016 estende il filtro lato server della chat a comuni domini senza protocollo, indirizzi email e IPv4. Gestisce anche alcune varianti Unicode del punto. Il controllo limita i rimandi a pagamenti esterni e conserva i normali importi decimali.
- L'adattatore Sendcloud scarta le tariffe senza codice e quelle riservate ai punti di ritiro quando si richiede la consegna a domicilio. I test usano risposte simulate. Il backend di collaudo espone preventivi e punti di ritiro agli utenti con email confermata, con attivazione esplicita e limite per istanza. La build di prova può usare nel checkout un preventivo per un pacco, a domicilio o presso un punto di ritiro. La migrazione 018 congela la tariffa nell’ordine a partire da un preventivo con scadenza associato all’acquirente e all’annuncio. Test SQL e HTTP con fornitori simulati. La migrazione 019 e il comando di manutenzione rimuovono soltanto i preventivi scaduti senza ordine. La pianificazione sul server remoto attende il collegamento dell’ambiente di prova. Restano da verificare interfaccia e tariffe con credenziali autorizzate e da completare indirizzi operativi, etichette e resi.

## Verifica degli account Stripe e Sendcloud

- Disponibile il comando `node scripts/check-market-providers.mjs` per aprire una sessione Stripe esclusivamente di test e consultare una tariffa Sendcloud senza creare etichette.
- Stripe ha creato una sessione sandbox da 17,70 € usando il segreto GitHub Actions. Il checkout usa i metodi configurati nella sandbox. Nessun pagamento è stato completato. La prova Sendcloud attende le credenziali autorizzate. [Verifica Stripe](https://github.com/marketplace-app123/marketplace-app/actions/runs/47153831141).

- Il 3 dicembre 2026 la prova manuale di ritiro a mano ha completato Stripe Checkout con carta di test. Articolo da 1,00 €, totale 1,75 €. Stripe CLI ha inoltrato la notifica firmata e il backend ha registrato l’ordine come pagato nel database isolato. Il ritorno a example.com era provvisorio. La beta web apre il profilo al ritorno da Stripe e ricarica gli ordini per un breve intervallo, in attesa della conferma del webhook. Su dispositivo gli ordini si ricaricano quando l’app torna in primo piano e il profilo è aperto. La beta distribuita e il webhook pubblico di staging restano da configurare e verificare. [Collaudo completo](https://github.com/marketplace-app123/marketplace-app/actions/runs/47158921374).

- Il backend espone disponibilità del processo e stato di preparazione del database senza mostrare configurazione o errori dei fornitori. Il server HTTPS di collaudo pubblicato e il database remoto isolato restano da collegare.

- Per gli ordini sandbox pagati con spedizione, il venditore può registrare un codice di tracciamento di prova. L’acquirente lo vede nel proprio ordine. La migrazione 020 verifica il ruolo del venditore, lo stato dell’ordine e il formato del codice. Il tracking automatico del corriere resta da integrare.

- La build di prova consente al venditore di salvare CAP di partenza, peso e dimensioni del pacco dal proprio annuncio. La migrazione 021 convalida i dati e riserva lettura e modifica al venditore, oltre alla lettura di servizio. Dalla migrazione 022 il checkout usa questi dati per il preventivo e rifiuta i preventivi precedenti a una modifica del pacco. I test HTTP verificano che i dati inviati dall’acquirente non sovrascrivano la scheda del venditore.

- Prima di chiedere una tariffa per il ritiro, il backend verifica che il punto sia presente tra i risultati Sendcloud per il CAP cercato e filtra i servizi incompatibili quando il corriere è identificato. Verifica eseguita con risultati Sendcloud simulati.

- Lo storico degli ordini di prova conserva il CAP di destinazione e identifica la consegna a domicilio o il punto di ritiro scelto, con il nome quando Sendcloud lo restituisce. La migrazione 023 recupera il CAP e il codice dei punti per gli ordini di prova precedenti.

- Le contestazioni sandbox possono essere aperte dall’acquirente dopo il pagamento. Una volta confermata la ricezione, si applica il termine in ore salvato al checkout. La richiesta appare nel pannello con MFA e il motivo è visibile all’acquirente e agli amministratori verificati. La migrazione 024 ammette una contestazione per ordine, senza avviare rimborsi. La migrazione 025 consente a un amministratore con MFA di respingere la richiesta con motivazione o registrare un rimborso già confermato da Stripe. L’acquirente vede l’esito e il registro amministrativo conserva la decisione. Restano da completare l’avvio dei rimborsi, le notifiche esterne, la riconciliazione dei chargeback e le regole operative.

- Il backend espone una richiesta di rimborso integrale sandbox riservata agli amministratori con MFA. È disattivata per impostazione predefinita e usa importi registrati, idempotenza Stripe e conferma via webhook. Collaudo con Stripe simulato. Il pannello di collaudo offre il comando con conferma esplicita e mostra lo stato della richiesta. Il collaudo con l’account Stripe di prova ha creato e rimborsato un pagamento sintetico, verificato l’idempotenza e riprodotto localmente l’evento restituito da Stripe. [Verifica rimborsi](https://github.com/marketplace-app123/marketplace-app/actions/runs/47165678602).

- La riconciliazione Stripe riconosce eventi distinti per lo stesso pagamento o rimborso già registrato. Il replay non riapre un ordine rimborsato. I test rifiutano eventi con importo o riferimento di pagamento non coerenti.

- Le segnalazioni di annunci e utenti entrano in una coda amministrativa con MFA. Il moderatore registra la presa in carico e l’esito motivato, con audit. L’autore consulta le proprie segnalazioni dal profilo. Per le segnalazioni di annunci attivi il moderatore può oscurare il contenuto e chiudere la segnalazione nella stessa operazione. Gli annunci vincolati a un ordine di prova in corso richiedono prima la gestione dell’ordine. Il database limita a dieci le segnalazioni per profilo nelle ultime 24 ore e blocca le autosegnalazioni. Le azioni sugli account restano separate.

- Gli amministratori con MFA possono limitare e riattivare un profilo, con motivazione e audit. La restrizione nasconde gli annunci al pubblico e blocca nuove pubblicazioni, messaggi, offerte e ordini. L’account resta utilizzabile per consultare lo storico e le richieste privacy. Il profilo mostra all’utente la motivazione della restrizione attiva. Resta da verificare il comportamento nei servizi esterni.

## Risultati di collaudo

- Test offline: PostgreSQL integrato per migrazioni/RLS, MFA, finestre commerciali, moderazione, chat, offerte, coda social e ordini; test Node per centesimi, idempotenza e firme.
- CI con Supabase completo: superata la verifica di conferma email, recupero password, MFA TOTP, Storage privato, pubblicazione dopo moderazione, preferiti, chat e offerte. Superato anche il percorso Checkout HTTP completo con provider simulato, inclusi rifiuto della firma errata e replay idempotente.
- Chromium: navigazione e avvio offline PWA verificati a 390 e 1280 pixel.
- FFmpeg: video verticale H.264 1080 × 1920 verificato. Generazione QR 720 × 720 e locandina verificata con un URL di prova.
- Audit npm produzione: zero vulnerabilità segnalate al controllo. Aggiornamento mirato di minimatch nella catena Expo/Fingerprint e verifica della generazione del fingerprint. Expo Doctor: 20 controlli superati, dopo la migrazione allo splash plugin e la pulizia delle dipendenze.
- Docker locale: spazio esaurito durante l'estrazione delle immagini Supabase. Il collaudo con stack completo è stato svolto sul runner GitHub, senza usare il database in produzione.
- APK Android di prova compilato e firma Android Debug verificata. Avvio dell’APK verificato anche su emulatore Android 35. L'artefatto prodotto dal commit `939718b4` contiene la stessa interfaccia dell'export PWA corrente. [Build Android](https://github.com/marketplace-app123/marketplace-app/actions/runs/47073001555) · [Test emulatore](https://github.com/marketplace-app123/marketplace-app/actions/runs/47078195927).
- I primi job iOS hanno evidenziato incompatibilità nella toolchain Swift e un download CocoaPods interrotto. Il workflow seleziona Xcode 26.4 o superiore, come richiesto da Expo SDK 58, e include una compilazione da sorgente come alternativa ai binari precompilati. La verifica in simulatore è distinta dalla distribuzione su dispositivi fisici. [Workflow nativi](https://github.com/marketplace-app123/marketplace-app/actions/workflows/market-native-beta.yml) · [Requisiti Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/).
- Il token Expo esistente è stato verificato in un workflow di sola lettura. L'autenticazione del connettore OpenAI Platform ha impedito la creazione della chiave. Nessun segreto è stato scritto. [Verifica Expo](https://github.com/marketplace-app123/marketplace-app/actions/runs/47073001658).

## Collaudo della beta prima del lancio

| Verifica | Esito e dipendenze |
| --- | --- |
| Ritorno Stripe sul web | Chromium ha verificato apertura del profilo dopo pagamento o annullamento e passaggio da ordine in attesa a pagato con conferma simulata. [Validazione GitHub riuscita](https://github.com/marketplace-app123/marketplace-app/actions/runs/47169926656). Per il collaudo distribuito servono un progetto Supabase isolato, un backend HTTPS con webhook sandbox e una build beta collegata a entrambi. |
| Spedizione | I test verificano preventivi simulati, importo registrato al checkout e rifiuto dei preventivi per annunci non visibili all’acquirente. Tariffe, punti di ritiro e tracking del corriere richiedono credenziali Sendcloud di prova. |
| Installazione | La beta Android della revisione `b56a8daf`, con il controllo del formato delle foto, è stata installata e avviata su emulatore. La firma di debug è stata verificata. Gli APK della CI sono artefatti temporanei. [Test Android](https://github.com/marketplace-app123/marketplace-app/actions/runs/47187228363). La revisione `7edeb00c` si è avviata sui simulatori iPhone e iPad e le schermate mostrano la pagina iniziale. Restano da verificare le revisioni successive e i dispositivi fisici. [Build per simulatori](https://github.com/marketplace-app123/marketplace-app/actions/runs/47175229197). |
| Backup | Il ripristino di schema e dati sintetici su un database isolato ha verificato i conteggi di annunci, ordini, account e metadati dei file. Una seconda prova ha confermato i privilegi delle tabelle, la configurazione delle policy e gli esiti di lettura testati per annunci e ordini. Una prova separata ha ripristinato una foto di collaudo con contenuto identico in un bucket privato, verificando il rifiuto della lettura anonima. Resta il collaudo del ripristino completo sull’ambiente distribuito. [Prova GitHub](https://github.com/marketplace-app123/marketplace-app/actions/runs/47179888196). |
| Pubblicazione | Servono autorizzazioni degli store, verifica legale e collaudo dei servizi esterni. Make è previsto dopo gli altri collegamenti. |

## Piano tecnico residuo

1. **Staging e autenticazione.** Configurare il progetto remoto isolato, email e redirect. Provare recupero password, TOTP e caricamento da dispositivi reali. Completare telefono, antifrode, moderazione immagini, revisione segnalazioni, sospensioni, backup/ripristino, monitoraggio, richieste privacy e cancellazione account.
2. **Commercio.** Collaudare con account Stripe di test e confrontare condizioni con Mangopay. Completare identità/payout venditore, rimborsi parziali, scadenze, chargeback, controversie, recensioni legate agli ordini e riconciliazione. Stabilire regole contrattuali prima di qualsiasi pagamento in produzione.
3. **Spedizioni.** Confrontare preventivi e API di Sendcloud, ShippyPro e Packlink PRO. L'adattatore Sendcloud per preventivi, punti di ritiro e tracking è testato con un provider simulato. Collegare un account di prova e completare etichette, danni, resi e flusso ordine. Confermare i corrieri disponibili con contratti e tratte reali.
4. **Crescita e qualità annunci.** Distanza/geolocalizzazione, sottocategorie, offerte lampo, push, IA per redazione facoltativa, rilevamento duplicati e sospetti, limiti di costo. Integrare calendario/locandine tramite feed e mantenere il sito come riferimento delle prenotazioni.
5. **Servizi digitali e social.** Collegare le assegnazioni gratuite alle interfacce e all'erogazione effettiva dei servizi, avviare acquisti opzionali con regole degli store, gestire abbonamenti. Collegare scenari Make separati, API ufficiali, piano editoriale e misurazione reale di visite, ricavi e conversioni.
6. **Beta e lancio.** Configurare credenziali EAS, Play Console e App Store Connect. Collaudo su Android, iPhone e iPad, screenshot store, pagina d'installazione stabile, QR definitivo, materiali e coinvolgimento degli espositori. Confermare con professionisti GDPR, DSA, DAC7, sicurezza prodotti, recesso, fiscalità e condizioni del marketplace.

Vedi [README.md](README.md), [integrazioni](docs/INTEGRAZIONI.md), [privacy e store](docs/PRIVACY_E_LANCIO.md) e [campagna di lancio](docs/CAMPAGNA.md).
