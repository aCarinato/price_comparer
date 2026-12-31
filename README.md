# Ricambi Chiari

## Pilot privato Viasanti · app 0.10.0 · protocollo 1

- [Distribuzione, verifiche e ripristino](docs/viasanti-pilot-deployment.md)
- [Guida rapida per gli operatori](docs/viasanti-guida-rapida.md)

Su Vercel seleziona **Import single project** per Next.js nella radice `./`. Imposta `NEXT_PUBLIC_APP_MODE=pilot` per Production e Preview e proteggi anche il dominio di produzione prima di consentire l’accesso. L’app **Beta** usa solo Chrome e propone **Finestra separata**. Il limite è di 10 codici.

**Aggiornamento dell’interfaccia** · Pubblica solo l’app sullo stesso dominio e ricarica la pagina al termine della ricerca. L’estensione **0.9.4** già installata supporta il confronto e la correzione della disponibilità Kramp. Le versioni di app ed estensione sono indipendenti. [Regole di confronto e prove offline](docs/results-comparison.md).

**Estensione 0.9.5 facoltativa** · Richiede un aggiornamento separato in Chrome per la prosecuzione automatica delle ricerche Granit con prezzi mancanti. La pubblicazione su Vercel lascia invariata l’estensione installata.

Per la prima installazione l’estensione va preparata sul Mac dopo aver verificato il dominio HTTPS stabile. Sostituisci il dominio di esempio con quello reale.

```bash
npm --prefix extension ci
PILOT_APP_ORIGIN=https://example.vercel.app npm run extension:package:pilot
```

Distribuisci `dist/ricambi-chiari-extension-0.9.5.zip` solo dopo aver verificato l’origine stampata e completato le prove manuali. `PILOT_APP_ORIGIN` serve solo alla compilazione locale dell’estensione. Le build per localhost e per Viasanti hanno lo stesso ID e richiedono profili Chrome distinti.

## Sviluppo locale

Lascia `NEXT_PUBLIC_APP_MODE` non impostata per mantenere Playwright, Chrome Extension e Agente AI.

Applicazione Next.js locale per cercare uno o più codici produttore su Tecno Garden, Errezeta Garden, Kramp e Granit e mostrare tutte le offerte pertinenti senza confondere originali, aftermarket, compatibilità e confezioni.

## Requisiti

- Node.js 22.x aggiornato (da 22.13) per app ed estensione
- npm
- accessi rivenditore validi per i portali che si desidera interrogare
- una chiave API OpenAI con accesso al modello scelto, solo per la modalità agente sperimentale

## Prima installazione

```bash
npm ci
npm run playwright:install
```

Il secondo comando installa il Chromium gestito da Playwright. Non viene usato il profilo del browser personale.

## Login Tecno Garden

Scegli **Playwright** e seleziona **Tecno Garden**. Se la scheda mostra **Connesso**, puoi cercare subito. Al primo accesso premi **Accedi**. Se la sessione è scaduta, premi **Accedi di nuovo**. Inserisci le credenziali solo nel portale Tecno Garden nella finestra dedicata. L’app rileva l’accesso, verifica una pagina prodotto, salva la sessione e chiude il browser automaticamente.

Il comando seguente rimane disponibile come procedura manuale di emergenza:

```bash
npm run login:tecnogarden
```

Si apre un Chromium dedicato e visibile. Inserire codice cliente e password direttamente nel sito, completare eventuali OTP o CAPTCHA manualmente e poi premere Invio nel terminale. Lo script verifica l'accesso su una pagina prodotto e salva lo storage state in `.auth/tecnogarden.json` con permessi `0600` (quando supportati).

Le credenziali non passano dall'applicazione. `.auth/` è esclusa da Git e non si trova in `public/`. Se la sessione scade, ripetere il comando. Lo script non tenta di aggirare CAPTCHA, OTP o blocchi di accesso.

## Stato Granit in Chrome

Il sito Granit ha mostrato una verifica Cloudflare/Turnstile ripetuta durante l'ispezione automatizzata del 29 ottobre 2026, mentre il browser normale dell'utente accede senza challenge. Questo indica un blocco specifico del browser controllato da Playwright. Il prototipo non tenta di aggirarlo.

```bash
npm run login:granit
```

Il comando sopra resta disponibile soltanto come helper diagnostico con profilo Chromium separato in `.playwright-profile/granit`; nelle prove correnti la verifica entra in loop e non produce una sessione utilizzabile. Non continuare a ripetere il challenge e non riutilizzare il profilo browser personale.

Il pilot Chrome usa il riquadro **Il Mio GRANIT** per verificare la sessione del profilo Chrome. Richiede `scripting` e l'accesso opzionale a `https://www.granit-parts.it/*`. Se il portale mostra una restrizione, la ricerca si ferma e l'app propone **Apri Granit**. La ricerca in primo piano di `698369` ha restituito nove offerte in 4,8 secondi. Il confronto delle schede `33270302` e `715698369` ha confermato prezzi lordo e netto, IVA, unità di vendita e disponibilità. Quando Granit conferma zero risultati, Chrome torna all'app con **Nessun risultato**. Il pilot `0.3.7` riporta anche le offerte per il codice alternativo mostrato da Granit, con la dicitura **Corrispondenza da verificare**.

## Login Errezeta

L'ispezione pubblica del 29 ottobre 2026 ha confermato che Errezeta risponde normalmente a Playwright senza una verifica anti-bot. Le ricerche pubbliche hanno restituito due prodotti per `698369` e un prodotto per `35061504`; prezzi e condizioni cliente non sono visibili senza accesso.

Scegli **Playwright** e seleziona **Errezeta Garden**. Se compare **Esito incerto**, premi **Ricontrolla** per verificare la sessione in background. Per accedere, usa **Accedi** o **Accedi di nuovo** e inserisci le credenziali nel portale. L’app verifica e salva la sessione, poi chiude la finestra.

Come fallback da terminale:

```bash
npm run login:errezeta
```

Inserire e-mail e password direttamente nel browser dedicato, mai nel terminale. Dopo il login, premere Invio: lo script apre una pagina prodotto nota, verifica la presenza di sessione o dati commerciali e salva `.auth/errezeta.json` con permessi `0600` dove supportati.

L'adapter Errezeta supporta sia navigazione deterministica sia Terra/Astra. Estrae prezzo cliente, prezzo base mostrato, disponibilità e trattamento fiscale “Tasse escluse”. Mantiene invece originale/aftermarket come non verificato quando il portale non lo dichiara esplicitamente e non interpreta automaticamente il marchio della macchina come marca fisica del ricambio.

## Login Kramp

Scegli **Playwright** e seleziona **Kramp**. Se la scheda mostra **Non connesso**, premi **Accedi** o **Accedi di nuovo**. Inserisci le credenziali esclusivamente nel portale Kramp e completa eventuali OTP o CAPTCHA. L’app rileva l’accesso automaticamente.

Il comando diagnostico seguente rimane disponibile:

```bash
npm run test:kramp-login
```

La sessione viene salvata in `.auth/kramp.json`. L'adapter limita l'estrazione alla griglia dei risultati, escludendo i prodotti suggeriti, e usa azioni di sola lettura per rivelare prezzo netto e disponibilità. Conserva separatamente il prezzo “Lordo” e il prezzo “Netto” mostrati da Kramp, ma lascia l'IVA non verificata. La quantità per confezione viene riportata quando dichiarata; la base prezzo resta non verificata. Kramp non è disponibile nella modalità agente.

La gestione accessi via UI è disponibile soltanto da `localhost`/`127.0.0.1`, accetta richieste della stessa origine e consente una sola finestra di login alla volta. Una procedura bloccata può essere chiusa con **Annulla**. Una ricerca, una verifica e un login non possono essere eseguiti contemporaneamente. La procedura scade dopo dieci minuti e non tenta di superare CAPTCHA, OTP o blocchi: questi passaggi restano manuali nel sito del fornitore.

Le schede dei fornitori selezionati mostrano lo stato dell’accesso locale. **Ultima verifica** indica l’ora del controllo della sessione. **Ricerca** indica che l’ultimo esito proviene da una ricerca. Dopo dieci minuti senza nuove conferme, **Connesso** passa a **Esito incerto** e puoi premere **Ricontrolla**. Se il portale richiede un nuovo accesso, la scheda mostra **Non connesso**.

## Avvio e ricerca

```bash
npm run dev
```

Apri [http://localhost:3000](http://localhost:3000), scegli uno o più fornitori e inserisci un codice per riga. Playwright accetta fino a 10 codici distinti. Cerca un codice alla volta e interroga in parallelo i fornitori selezionati. Con cinque codici e tre fornitori, il riepilogo conta 15 ricerche e si aggiorna al termine di ogni codice.

Playwright e Chrome Extension mostrano le offerte nello stesso formato. Per un solo codice, usa i filtri per fornitore. Per più codici, apri una o più righe per confrontare le offerte già disponibili. Apri un’offerta per vedere prezzi, IVA, confezione e link al prodotto. **Dettagli tecnici** mostra tempi ed esiti della ricerca.

**Annulla batch** conserva i codici già completati. **Cancella risultati Playwright** rimuove i risultati dalla pagina. Il server conserva il batch solo in memoria fino al riavvio o al batch successivo. [Prova Playwright con cinque codici](docs/chrome-extension-progress.md#playwright-desktop-batch-2026-12-29)

Ogni offerta mostra anche l'immagine prodotto quando il fornitore la espone; in caso contrario viene usato un segnaposto. L'immagine è informativa e non partecipa al matching o alla classificazione. Gli script `dev` e `start` forzano il bind a `127.0.0.1`; non avviare manualmente il server con `-H 0.0.0.0`.

### Metodo di ricerca

Scegliere il metodo e i fornitori, inserire il codice e premere **Cerca offerte**. Il modulo conserva il testo e le scelte passando da un metodo all’altro. I fornitori incompatibili risultano disabilitati. Per più codici scegliere **Playwright** o **Chrome Extension** con i fornitori compatibili.

| Metodo | Fornitori | Codici | Sessione |
|---|---|---|---|
| Playwright | Tecno Garden, Errezeta Garden, Kramp | Da 1 a 10 | Accesso locale dalla scheda del fornitore |
| Chrome Extension | Tecno Garden, Errezeta Garden, Kramp, Granit | Da 1 a 10. Con Granit, da 2 in su solo in **Finestra separata** | Profilo Chrome, verifica alla selezione e durante la ricerca |
| Agente AI | Tecno Garden, Errezeta Garden | 1 | Stesso accesso locale di Playwright, con modello Terra o Astra |

### Come leggere i risultati

Con più codici la tabella mostra il prezzo cliente dell’articolo esatto, anche se non disponibile. In assenza di un codice esatto può mostrare un compatibile dichiarato. I suggerimenti compaiono solo come conteggio. Apri un codice per confrontare i fornitori o premi una cella per vedere le offerte del singolo fornitore.

**Confronto** riunisce gli articoli di tutti i fornitori per tipo di corrispondenza. **Fornitore** li suddivide prima per portale. Filtri e ordinamento agiscono sulle offerte già ricevute. **Azzera filtri** ripristina la rilevanza e tutte le offerte. I conteggi della ricerca restano invariati e separano gli esiti completi da quelli parziali.

- **Codice articolo esatto** indica che il codice articolo coincide con quello cercato, inclusi prefissi e suffissi.
- **Compatibilità dichiarata dal fornitore** indica che il codice completo compare tra i riferimenti originali o compatibili del prodotto.
- **Da verificare** indica che manca una conferma per quel codice. Controlla i riferimenti prima di ordinare. Un codice nel titolo, un codice alternativo di Kramp o una sostituzione proposta da Granit restano suggerimenti senza una conferma separata.

**Originale** e **Aftermarket** descrivono il tipo di articolo. Verifica sempre anche la corrispondenza. Se vedi **Solo suggerimenti**, ricontrolla il codice inserito, in particolare la parte dopo la barra. Per esempio, `182004340/1` e `182004340/10` restano due ricerche distinte.

**Esito non verificato** indica che l’app non è riuscita a leggere o a confermare i risultati per quel codice. Controlla il sito del fornitore. **Nessun risultato** richiede la conferma esplicita del portale.

### Estensione Chrome locale

L’estensione confronta i fornitori in parallelo anche per un solo codice. Scegli **Chrome Extension** e usa **Abilita** per concedere il permesso ai singoli siti. **Sito abilitato** indica solo il permesso Chrome. Le sessioni di Playwright restano separate.

Quando scegli Chrome Extension o selezioni un fornitore abilitato, l’estensione controlla l’accesso in una scheda temporanea. La verifica apre la pagina iniziale del portale senza inviare codici prodotto. Dopo **Abilita**, premi **Verifica**. Durante il controllo compare **Verifica in corso…**.

La scheda di ogni fornitore mostra l’ultimo esito, l’ora e la sua origine (**Ultima verifica** o **Ricerca**). Dopo due minuti l’esito rimane visibile. Se selezioni di nuovo il fornitore dopo questo intervallo, Chrome ripete il controllo. Ogni ricerca controlla comunque l’accesso.

- **Connesso** indica che il portale ha confermato l’accesso all’ora mostrata. Puoi procedere direttamente con la ricerca. Per Tecno Garden, il pilot riconosce anche il comando **LOGOUT** visibile nell’intestazione e attende il caricamento dei controlli dell’account.
- **Non connesso** indica che il portale ha richiesto il login. Premi **Accedi**, usa lo stesso account nello stesso profilo Chrome e poi premi **Ricontrolla**. Per aggiornare un risultato precedente usa **Riprova ricerca**.
- **Esito incerto** indica che il portale non ha dato una risposta chiara. Ad esempio, il catalogo pubblico di Tecno Garden da solo non conferma l’accesso. Puoi usare **Apri sito** e poi **Ricontrolla**. Se appare **Accesso bloccato**, fermati e controlla il portale. Deseleziona il fornitore per proseguire con gli altri.

Scegli **Finestra attuale** (predefinita) oppure **Finestra separata** anche con un codice. Premi **Cerca offerte**. Per un codice con più fornitori, scegli il nome di un fornitore per filtrare le offerte o **Tutti i fornitori** per confrontarle. Apri una riga per vedere immagine, riferimenti, prezzi, IVA, confezione e link al portale. **Dettagli tecnici** mostra tempi e diagnostica delle ricerche con offerte.

Per più codici, inserisci da 2 a 10 codici distinti e premi **Cerca N codici**. Se hai selezionato Granit, scegli prima **Finestra separata**. Ogni fornitore procede in autonomia, una ricerca per volta. Con cinque codici e quattro fornitori vedrai 20 ricerche. Apri un codice per consultare le offerte già disponibili. **Annulla ricerca** o **Annulla batch** ferma le ricerche in corso e in attesa, conservando i risultati già ricevuti.

La finestra separata usa lo stesso profilo. Lascia che l’estensione gestisca le schede nella finestra separata. Se selezioni o sposti una scheda in background, si ferma il relativo fornitore.

**Batch Granit sperimentale.** Mantieni visibile la finestra separata senza ridurla a icona. Chrome seleziona una nuova scheda Granit per ciascun codice e torna alla scheda di avanzamento tra una ricerca e l’altra. Durante la prova la finestra separata è tornata in primo piano a ogni nuova ricerca, interrompendo il lavoro nella finestra principale. Gli altri fornitori lavorano in background.

Le estensioni **0.9.4** e **0.9.5** attendono fino a 12 secondi dalla comparsa dei risultati Granit se mancano prezzi netti attesi o disponibilità. Le offerte **da richiedere** o **non più fornibile** possono essere senza prezzo. Il riepilogo indica quante ricerche completate hanno restituito risultati parziali. Apri il codice per vedere quante offerte Granit sono rimaste senza prezzo netto.

Con più codici, se mancano tutti i prezzi attesi, entrambe conservano il **Risultato parziale**. La **0.9.4** può lasciare la scheda aperta e sospendere i codici successivi. La **0.9.5** prova a chiudere la propria scheda e passa automaticamente al codice successivo quando torna alla scheda di avanzamento. Con un solo codice la scheda resta aperta per il controllo dei prezzi.

Se la finestra è ridotta a icona o la scheda di avanzamento non è attiva, la **0.9.5** ricontrolla dopo un secondo. Se il problema persiste o la chiusura della scheda precedente è incerta, le ricerche Granit rimanenti vanno in pausa. Con **In pausa · attendi**, lascia terminare le altre ricerche. Quando compare **Da riprendere**, controlla i prezzi nelle eventuali schede Granit rimaste aperte e chiudile. Verifica gli account e premi **Riprendi ricerca** entro l’orario indicato. Per aggiornare un risultato parziale già acquisito, salva i dati che ti servono e avvia una nuova ricerca.

**Recupero delle ricerche Chrome.** Lascia aperta la scheda originale dell’app. Puoi ricaricarla allo stesso indirizzo o usare **Riconnetti ricerca** dopo una disconnessione. Se chiudi o sposti la scheda in un’altra finestra, la ricerca viene fermata e cancellata. Una seconda scheda non può recuperarla. Se chiudi la finestra separata oppure chiudi o ricarichi la pagina di avanzamento, interrompi la ricerca. Puoi ancora consultare le offerte nella scheda originale.

Dopo un’interruzione, controlla i codici indicati per ciascun fornitore e chiudi manualmente eventuali schede di lavoro rimaste aperte. Se compare **Riprendi ricerca**, verifica gli stessi account, seleziona la conferma e premi il pulsante entro 30 minuti dall’avvio. Ripartono solo le ricerche sospese mai avviate. Verifica separatamente le operazioni interrotte. **Annulla batch** rende definitiva la cancellazione delle ricerche ancora da fare.

Se un codice mostra **Accesso richiesto**, accedi al portale con lo stesso account e attendi che le ricerche in corso finiscano. Se hai cercato più codici, apri la riga del codice. Verifica il fornitore, seleziona la conferma e premi **Riprova ricerca** entro 30 minuti dall’avvio del batch. Il risultato del singolo fornitore viene aggiornato nella stessa riga. Puoi farlo prima o dopo **Riprendi ricerca**. In modalità **Finestra separata** si apre una nuova finestra di lavoro. Se il fornitore aveva già restituito offerte prima di richiedere l’accesso, effettua una nuova ricerca separata per i codici mancanti.

Per Tecno Garden, l’estensione attende 1,5 secondi per verificare se i controlli di accesso restano visibili. **Esito tecnico** distingue il modulo di accesso, il comando «Accedi» e una richiesta di autenticazione HTTP 401. Questi segnali da soli non confermano che la sessione sia scaduta.

L’estensione usa `storage` e `alarms` per conservare l’ultima ricerca nella sessione Chrome fino a due ore dall’avvio. Ogni nuova ricerca Chrome, anche di un solo codice, sostituisce la precedente. Usa **Cancella risultati Chrome** prima di cambiare account. L’estensione verifica l’accesso, ma non può verificare l’identità dell’account. Riavviando Chrome o ricaricando l’estensione si perde il batch. Il limite predefinito resta di 10 codici. [Recupero, prove manuali e configurazione del pilot a 40 codici](docs/chrome-extension-progress.md#phase-8--reliability-and-recovery-2026-12-29)

L'app Next.js e l'estensione hanno installazioni e build separate. Da una nuova copia del repository:

```bash
cd /Users/alessandrocarinato/Documents/Projects/price_comparer
npm ci
npm --prefix extension ci
npm run extension:check
npm run extension:test
npm run extension:build
```

`npm run build` compila soltanto Next.js. `npm run extension:build` compila soltanto l'estensione e verifica manifest, ID, origini, permessi e assenza di riferimenti Node.js/Playwright/OpenAI nel bundle. La cartella da caricare sul Mac è esattamente:

```text
/Users/alessandrocarinato/Documents/Projects/price_comparer/extension/.output/chrome-mv3-pilot
```

Installazione manuale in Chrome:

1. Aprire `chrome://extensions/`.
2. Attivare **Modalità sviluppatore**.
3. Fare clic su **Carica estensione non pacchettizzata** e scegliere la cartella `chrome-mv3-pilot` indicata sopra, non la cartella `extension/` e non `.output/chrome-mv3`.
4. Verificare che Chrome mostri l'ID `iecaedgjnjaihdmjignbdnkkbkemnmkd`.
5. In un terminale separato eseguire `npm run dev`, quindi aprire `http://127.0.0.1:3000` oppure `http://localhost:3000`. L'indicatore deve mostrare **Estensione connessa**, **Versione 0.9.5** e **Protocollo 1**.

L'ID è stabile grazie alla chiave pubblica di sviluppo in `lib/extension/config.json`. La build locale consente messaggi esterni soltanto da `http://localhost:3000` e `http://127.0.0.1:3000`, con porta verificata anche dal service worker. La build `npm run extension:build:production` esclude la connessione locale e i permessi fornitore.

Dopo ogni nuova `npm run extension:build`, tornare a `chrome://extensions/`, premere **Ricarica** sulla scheda di Ricambi Chiari, poi ricaricare la pagina con `⌘R` oppure premere **Riprova** nell'indicatore. Per provare lo stato assente, disattivare l'estensione e ricaricare la pagina; per ripristinarla, riattivarla, premere **Ricarica** se Chrome lo richiede e poi **Riprova**. `npm run extension:dev` usa il browser/profilo di sviluppo gestito da WXT, che può non contenere le normali sessioni del profilo Chrome dell'operatore; per il pilot usare preferibilmente la build non pacchettizzata nel profilo scelto.

Per confrontare il codice `698369`:

1. Accedere manualmente a [Tecno Garden](https://www.tecnogarden.com/) nello stesso profilo Chrome in cui è caricata l'estensione. Tornare all'app e inserire solo `698369`.
2. Selezionare **Chrome Extension** e solo **Tecno Garden**, premere **Abilita Tecno Garden** se necessario, poi **Cerca offerte**. L'estensione usa una scheda in background per la ricerca e i dettagli. Lasciarla in background fino al risultato.
3. Annotare le offerte, i codici e i riferimenti, il prezzo cliente, l'IVA, la confezione o base prezzo, la disponibilità e il tempo. Usare **Apri prodotto** per controllare i campi dichiarati nel portale.
4. Selezionare **Playwright** e solo **Tecno Garden**. Verificare che la scheda mostri **Connesso** e che si stia usando lo stesso account. Lasciare `698369` e premere **Cerca offerte**. Confrontare i campi per codice articolo, tenendo conto dell'orario di ciascuna ricerca.

Il permesso opzionale `scripting` consente di leggere i dati visibili e usare i controlli di ricerca nella scheda dedicata. L'estensione usa `webRequest` per confermare la richiesta del filtro e l'eventuale blocco di accesso sulla stessa scheda. Entrambi sono richiesti insieme all'accesso al solo dominio Tecno Garden. Per provare il rifiuto, annullare la richiesta quando Chrome la mostra. I permessi sul sito si gestiscono da **Dettagli** dell'estensione in `chrome://extensions/`.

Se Tecno Garden apre un nuovo catalogo senza confermare il filtro, l’estensione controlla il **Codice Tecno Garden** e i **Codici originali** di ogni articolo. Una confezione di filtri può riportare il codice esatto del contenuto solo nel titolo. In questo caso l’app mostra **Da verificare**. Controlla la compatibilità e la base del prezzo prima di confrontare una confezione con un pezzo singolo.

Se Chrome conferma il codice inviato direttamente al catalogo, l’app può mostrare anche un unico suggerimento con un riferimento diverso. La corrispondenza resta da verificare. I suffissi come `/1` e `/10` restano distinti. **Nessun risultato** richiede la conferma della ricerca e un messaggio esplicito del fornitore. In caso di errore di lettura, controlla il portale.

Per verificare la ricerca singola Granit, usare ad esempio `698369`.

1. Nel profilo Chrome con l'estensione, verificare che la pagina Granit mostri **Il Mio GRANIT** dopo l'accesso. [Granit Parts](https://www.granit-parts.it/)
2. Per raccogliere la diagnostica, aprire **service worker** nella scheda di Ricambi Chiari in `chrome://extensions/` e tenere aperta **Console**.
3. Selezionare **Chrome Extension** e solo **Granit**, inserire `698369`, premere **Abilita Granit** se necessario e poi **Cerca offerte**. Lasciare selezionata la nuova scheda Granit fino al termine della verifica.
4. Se tutti i prezzi mancano nell'app, controllare se la scheda Granit lasciata aperta mostra **Lordo** e **Netto** per `33270302`. Copiare la riga **[Granit] Dati commerciali** dalla console.
5. Per l'articolo `33270302`, verificare il nome **GRANIT Filtro aria** e confrontare **Lordo**, **Netto**, IVA e disponibilità con la pagina dei risultati. Controllare anche la confezione da sei di `7154216` e la dicitura **da richiedere** di `17587698369`.
6. Per verificare l'esito vuoto, cercare `182004340/10` dall'app. Quando Granit conferma zero risultati, Chrome chiude la scheda di lavoro e torna all'app con **Nessun risultato**.
7. Cercare `35061504` dall'app. Quando Granit sceglie `35061508` come alternativa, verificare che l'app mostri entrambi i codici e le offerte contrassegnate **Da verificare**.
8. Se appare **Accesso richiesto**, aprire Granit e accedere dal portale. Se appare **Accesso da verificare**, annotare lo stato e l'indicatore di accesso visibile. Se appare **Accesso bloccato**, fermare la prova e usare il link manuale.
9. Verificare anche il rifiuto e la revoca del permesso da **Dettagli** in `chrome://extensions/`. Il rifiuto deve fermarsi prima di aprire Granit. Controllare che le schede preesistenti restino aperte ai rispettivi indirizzi.

Il manifest del pilot continua a dichiarare `webRequest` soltanto per Tecno Garden. Granit, Errezeta e Kramp chiedono `scripting` e il proprio host. Le fixture Chromium verificano queste richieste con `webRequest` non concesso. Dopo la build del pilot e l'installazione di Chromium per Playwright, `npm run extension:test:browser` prova tutti e quattro i connettori. `npm run extension:test:browser:errezeta` e `npm run extension:test:browser:kramp` eseguono le singole suite. Il test di reindirizzamento Tecno Garden usa OpenSSL per generare un certificato temporaneo per il server locale. Tutte le fixture fornitore usano pagine sintetiche e DNS pubblico disabilitato.

#### Confronto manuale Errezeta Garden per `35061504`

1. Con il pilot `0.9.5`, accedere dal portale nel profilo Chrome dell'estensione. Cercare `35061504` sul sito e aprire i dettagli di ciascuna offerta. [Errezeta Garden](https://errezetagarden.com/)
2. Tornare all'app, lasciare solo `35061504` nel campo e selezionare **Chrome Extension** e solo **Errezeta Garden**. Premere **Abilita Errezeta Garden** se necessario e poi **Cerca offerte**. Lasciare la scheda di lavoro in background e verificare **Metodo: Chrome Extension** nel risultato.
3. Eseguire la stessa ricerca con **Cerca offerte**, selezionando solo **Errezeta Garden** e **Playwright**. Verificare prima che la scheda mostri **Connesso** e che la sessione appartenga allo stesso account usato nel portale.
4. Affiancare sito, Chrome e Playwright per codice articolo. Confrontare tutte le offerte e varianti, riferimenti, prezzo di listino, prezzo cliente, IVA, disponibilità e confezione. Annotare l'ora e gli eventuali scostamenti. Una quantità di confezione senza base prezzo dichiarata resta **base prezzo non verificata**.

Il riferimento storico del 29 ottobre 2026 è una sola offerta Playwright per `35061504`. La corrispondenza e gli importi della prova attuale dipendono da ciò che il portale mostra per l'account. Durante una prova con sessione scaduta, l'app deve mostrare **Accesso richiesto** e il link **Apri Errezeta Garden**. Per controllare **Nessun risultato** usare una ricerca che il portale conferma vuota dopo l'accesso.

#### Confronto manuale Kramp per `698369` e `35061504`

1. Con il pilot `0.9.5`, accedere a Kramp dal portale nello stesso profilo Chrome dell'estensione. [Kramp Italia](https://www.kramp.com/shop-it/it)
2. Nell'app inserire `698369` e selezionare **Chrome Extension** e solo **Kramp**. Premere **Abilita Kramp** se necessario e poi **Cerca offerte**. Lasciare la scheda di lavoro in background. Verificare che **Metodo: Chrome Extension** compaia nel risultato.
3. Eseguire `35061504` con lo stesso pulsante, poi ripetere `698369`. Controllare che il titolo e le schede corrispondano al codice della ricerca corrente. Per `35061504` confrontare il codice articolo e i riferimenti con tutti i suffissi. Le corrispondenze con riferimenti differenti devono restare **Da verificare**.
4. Affiancare il portale e **Cerca offerte** con solo **Kramp**, **Playwright** e una sessione Playwright dello stesso account. Per ciascun codice articolo verificare **Lordo**, **Netto**, disponibilità, **Unità** e **Quantità per confezione**. Annotare l'ora e gli eventuali scostamenti. L'IVA e la base prezzo restano da verificare.
5. Se Kramp mostra **Promo**, aprire **Netto** sul portale. Confrontare il prezzo in vigore con quello accanto a **Promo** nell’app, sia nella riga chiusa sia nei dettagli. Il prezzo barrato non deve comparire come prezzo netto. Se la promozione è finita, ripetere il controllo con un articolo in offerta.

Chrome e Playwright aprono **Netto** nei risultati Kramp. Se manca un prezzo univoco, lo cercano anche nella scheda dello stesso articolo. Quando il prezzo resta ambiguo, l’app mostra **Prezzo non rilevato** e conserva gli altri dati dell’offerta.

Per una verifica ancora incompleta usare **Apri Kramp** nel risultato. In caso di **Accesso bloccato**, terminare la prova dell'estensione e usare il portale manualmente. Il confronto storico Playwright del 30 ottobre riporta tre offerte per `698369` e due per `35061504`. [Checklist e risultati della Fase 5](docs/chrome-extension-progress.md)

### Adapter agente sperimentale

Selezionando **Agente AI**, Terra (`gpt-6.1-terra`, predefinito) o Astra (`gpt-6-astra`) controlla la ricerca nel browser locale tramite il `ComputerToolset` ufficiale. Dopo la navigazione, prezzi, codici e disponibilità vengono ancora estratti e validati dal parser deterministico.

Per provarlo, copiare `.env.example` in `.env.local`, inserire la propria chiave API e riavviare `npm run dev`:

```bash
cp .env.example .env.local
```

Inserire la chiave direttamente nel file locale, mai in chat, codice sorgente o output condiviso. `.env.local` è escluso da Git. L'accesso a ChatGPT o Codex non include automaticamente credito o autorizzazioni API; il progetto OpenAI deve poter usare il modello selezionato.

Durante la ricerca agente, screenshot del browser contenenti prezzi e altri dati visibili dell'account vengono inviati all'API OpenAI. Le richieste usano `store: false`; l'app non salva né registra screenshot e non permette al modello di compilare campi di login. L'agente è limitato al dominio del fornitore selezionato e non può aprire carrello, lista desideri, account o ordini. Una richiesta di conferma di sicurezza interrompe il lavoro invece di essere approvata automaticamente.

La UI mostra durata totale e tempi delle singole fasi (avvio browser, verifica sessione, ricerca/navigazione e dettagli prodotto). Per l'agente mostra inoltre modello, numero di chiamate API e token. Non calcola un costo monetario perché prezzi e condizioni API possono cambiare. Ogni prova API può generare costi.

Gli endpoint `POST /api/search` e `POST /api/batch-search` accettano solo JSON, verificano l'origine locale, validano i codici e permettono un solo lavoro attivo nel processo. Il batch espone stato via `GET /api/batch-search` e annullamento via `DELETE`; job e lock sono intenzionalmente in memoria, adatti solo a questo prototipo locale a processo singolo, non a più istanze o alla produzione.

Con Playwright e Agente AI i fornitori selezionati vengono interrogati in parallelo, ciascuno nel proprio browser context isolato. All'interno di un fornitore vengono aperte al massimo tre pagine dettaglio contemporaneamente. Nel percorso deterministico Tecno Garden blocca immagini, font e media nel browser di automazione; Errezeta conserva le risorse richieste dal suo storefront perché l'intercettazione ne impediva l'inizializzazione affidabile. Le immagini mostrate nella UI sono caricate separatamente dal browser dell'utente.

## Verifiche di sviluppo

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run extension:check
npm run extension:test
npm run extension:build
npm run test:search:offline
```

La prova `npm run test:search:offline` richiede entrambe le build e Chromium. Usa la pagina statica compilata, API intercettate e pagine fornitore sintetiche. Per verificare solo l’interfaccia locale, esegui `npm run build` e poi `npm run test:search:offline -- --playwright-only`. Usa `npm run test:search:offline -- --granit-batch-only` per i batch Granit e `npm run test:search:offline -- --windows-only` per le prove della finestra separata con gli altri tre fornitori. [Confronto manuale e limiti della Fase 6](docs/chrome-extension-progress.md#phase-6--unified-execution-interface-2026-12-28)

I test coprono normalizzazione dei prezzi italiani, preservazione dei codici, natura del prodotto, tipo di corrispondenza, incertezza della base prezzo delle confezioni e classificazione prudente degli esiti di ricerca. Non simulano il sito remoto.

Per una regressione manuale sui portali reali, dopo avere verificato le tre sessioni locali:

```bash
npm run regression:live
```

Il comando esegue sequenzialmente un piccolo insieme di ricerche note e controlla soltanto stato e numero minimo di offerte; non salva prezzi, disponibilità, HTML, screenshot, cookie o credenziali. È possibile limitare il controllo a un fornitore, per esempio con `npm run regression:live -- kramp`. Non viene eseguito durante l'uso normale, la build o i test automatici, così non rallenta l'app e non genera traffico remoto non necessario. Le soglie sono baseline puntuali: se un catalogo cambia legittimamente, vanno aggiornate solo dopo un confronto manuale con il portale.

Ogni risultato API include inoltre una diagnostica strutturata e sicura composta da codice, fase ed eventuale conteggio osservato. La diagnostica non contiene testo delle pagine, URL visitati, prezzi, cookie o dati dell'account; nella UI è mostrata come **Esito tecnico**.

## Risoluzione problemi

- **“Another next dev server is already running”**. Se l’app risponde, usa l’indirizzo indicato. Per riavviarla, premi `Ctrl+C` nel terminale che ha avviato `npm run dev` e attendi che ricompaia il prompt prima di rilanciare il comando. Anche con la porta 3000 libera, il processo precedente può ancora tenere il blocco su `.next/dev/lock` durante la chiusura.
- **“Chromium non è installato”**: eseguire `npm run playwright:install`.
- Se compare **Accesso richiesto** con Playwright, seleziona il fornitore e usa **Accedi** o **Accedi di nuovo**. Per Chrome, accedi nel profilo Chrome e premi **Ricontrolla**.
- **Timeout**: verificare la connessione e riprovare manualmente; non ci sono retry automatici.
- **Blocco di accesso/CAPTCHA**: aprire il sito manualmente. Il prototipo si ferma e non aggira la protezione.
- **Esito non verificato**: la struttura del sito potrebbe essere cambiata. I campi non verificabili non vengono inventati e un prezzo mancante non viene mostrato come zero.
- **Ricerca già in corso**: attendere la fine; non esiste una coda in background.
- **“OPENAI_API_KEY non configurata”**: creare `.env.local` come sopra e riavviare il server.
- **Modello non disponibile**: verificare nel progetto OpenAI l'accesso a `gpt-6.1-terra` o `gpt-6-astra`; provare prima Terra.
- **Errore dell'agente**: riprovare con lo stesso codice e conservare durata e token mostrati. Non esistono retry automatici.

## Limiti intenzionali

- Uso locale per una persona. Fino a 10 codici con Playwright o Chrome Extension. Granit richiede Chrome Extension e, per più codici, **Finestra separata**.
- Nessun database, coda, worker separato, cloud, ordine o modifica del carrello.
- Nessuna persistenza dei risultati.
- Le immagini restano sui domini autorizzati dei fornitori e sono caricate direttamente dal browser, senza copiarle nel progetto; possono quindi non essere disponibili se il fornitore le rimuove o ne blocca il caricamento.
- Timeout massimo di 60 secondi per l'adapter deterministico e 120 secondi per l'agente; il browser viene chiuso anche in caso di errore o timeout.
- La concorrenza è volutamente limitata: tre dettagli per fornitore e un solo confronto complessivo, senza retry automatici.
- Prezzi e disponibilità sono puntuali e legati all'account. La base prezzo resta “non verificata” finché il sito non la dichiara chiaramente.
- Lo storage state può non essere sufficiente se Tecno Garden introduce requisiti legati a un profilo persistente; in quel caso il flusso di login dovrà essere adattato, senza riusare il profilo personale.
- L'agente è un esperimento locale: non è un fallback automatico, non estrae autonomamente i valori commerciali e non rende il flusso pronto per la produzione.

## Protocollo di confronto suggerito

Provare ogni codice prima con l'adapter deterministico, poi con Terra e infine con Astra. Per ogni esecuzione annotare: offerte attese/trovate, campi incompleti, durata, chiamate API e token. Ripetere almeno tre volte in momenti diversi prima di trarre conclusioni sull'affidabilità. Non confrontare risultati commerciali ottenuti in momenti diversi come se prezzi e disponibilità fossero immutabili.

## Stato della verifica

L'esplorazione pubblica del 28 ottobre 2026 ha confermato i campi e i percorsi correnti del sito. Il 29 ottobre 2026 sono stati completati lookup Playwright locali autenticati per `698369` e `35061504`: sono state trovate rispettivamente tre e due offerte, con prezzo di listino, prezzo cliente e disponibilità estratti per ciascuna. I valori commerciali non sono riportati nella documentazione perché legati all'account e al momento della ricerca. Non sono ancora stati eseguiti test di affidabilità ripetuti nel tempo.

L'adapter agente Tecno Garden è stato provato live dall'utente con Terra e Astra sui due codici noti, ottenendo le stesse offerte del percorso deterministico. Questo resta un test funzionale ristretto, non una prova di affidabilità ripetuta.

Il 29 ottobre 2026 l'adapter deterministico Errezeta è stato verificato end-to-end con sessione locale: `698369` ha restituito due offerte e `35061504` una, con prezzi cliente, prezzi base, disponibilità e tasse escluse. L'adapter agente Errezeta è compilato e testato staticamente, ma deve ancora essere provato live dall'utente con Terra e Astra.

Il 30 ottobre 2026 Kramp è stato verificato con login manuale locale e senza challenge anti-automazione. L'adapter deterministico ha completato `698369` in circa 11,6 secondi con tre offerte e `35061504` in circa 13,8 secondi con due offerte. Ha estratto codici, riferimenti originali, prezzo lordo e netto mostrati, disponibilità, marchio, quantità per confezione e immagini. Per `35061504` le due corrispondenze restano prudentemente “da verificare”, perché Kramp dichiara riferimenti differenti o con suffisso e il prototipo non normalizza tali suffissi senza una regola verificata. Sono prove puntuali, non test di affidabilità ripetuti.

Dopo l'ottimizzazione locale del 29 ottobre 2026, una prova deterministica parallela di `35061504` ha completato entrambi i fornitori in circa 12,5 secondi: Tecno Garden ha restituito due offerte ed Errezeta una. In prove separate, `698369` ha richiesto circa 6,4 secondi su Tecno Garden e 5,5 secondi su Errezeta. Sono misure puntuali, non garanzie né test di carico o affidabilità ripetuta.

Queste sono quattro soglie diverse:

1. **Esplorazione browser riuscita**: una visita manuale/remota ha osservato il comportamento del sito.
2. **Lookup locale automatizzato funzionante**: Playwright locale, con sessione locale, restituisce le offerte reali.
3. **Affidabilità ripetuta**: più ricerche in momenti diversi hanno confermato selettori e tempi.
4. **Prontezza produttiva**: richiederebbe sicurezza, osservabilità, gestione operativa e test ulteriori; non è l'obiettivo di questa fase.
