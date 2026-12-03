# Eventi e Fiere Market

Il mercatino che non chiude mai.

## Sviluppo

Usare Node 24 e un progetto Supabase dedicato allo sviluppo.

1. Eseguire `npm ci`.
2. Copiare `.env.example` in `.env.local` e configurare URL e chiave **pubblicabile** di Supabase.
3. Applicare `backend/schema.sql` su un nuovo database Supabase, quindi i file in `backend/migrations` in ordine numerico. Su database che hanno già lo schema iniziale, applicare solo le migrazioni mancanti.
4. Abilitare la conferma email e TOTP, quindi registrare gli URL di reindirizzamento. Usare l'origine esatta del sito web di collaudo, più `eventiefieremarket:///auth` e `eventiefieremarket:///auth/recovery` per l’app installata. Per la beta usare lo schema `eventiefieremarketbeta` negli stessi due URL.
5. Eseguire `npm run web` oppure `npm start`. Per un export PWA eseguire `npm run export:web` e servire `dist/` su HTTPS all'origine prevista.

Per collaudare la moderazione, un operatore del progetto Supabase inserisce l'UUID del proprio utente in `public.market_admins` tramite un canale amministrativo. Dalla scheda Profilo, l'operatore apre Amministrazione e configura o verifica il fattore TOTP. I controlli SQL richiedono la sessione con livello AAL2. Le foto negli annunci attendono moderazione insieme all'annuncio. Il caricamento salva ciascun file singolarmente.

## Verifiche

- `npm test` controlla regole commerciali di base, migrazioni e autorizzazioni attraverso un database PostgreSQL integrato con schemi Auth e Storage di collaudo.
- `npm run export:web` genera la PWA.
- `npx expo export --platform android --platform ios --output-dir dist-native` verifica il bundling JavaScript nativo.
- I profili EAS definiscono build interne e di produzione. Collegare il progetto EAS del nuovo marketplace e verificare gli identificativi iOS e Android prima di firmare una build. I workflow storici che estraggono gli ZIP riguardano il materiale precedente.

Consultare [PROJECT_STATUS.md](PROJECT_STATUS.md) per lo stato delle funzionalità.
