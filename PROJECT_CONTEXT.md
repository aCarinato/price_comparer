# Contesto del progetto

## Obiettivo concordato

Ridurre il tempo impiegato da un rivenditore di attrezzature da giardinaggio per confrontare ricambi. La stima di circa 30 ore al mese proviene da un singolo rivenditore e non è ancora validata né garantita.

Il prototipo è **locale**, monoutente, in un solo progetto Next.js App Router con TypeScript, runtime Node.js e Playwright/Chromium. Supporta adapter deterministici per Tecno Garden, Errezeta Garden e Kramp. Aiuta una decisione di acquisto, ma non ordina, non modifica carrelli e non agisce autonomamente.

## Ambito attuale

- Uno o fino a 10 codici produttore per ricerca; un codice per riga, duplicati identici rimossi.
- Tutte le corrispondenze pertinenti, senza selezionare implicitamente la prima.
- Prezzo mostrato, prezzo cliente, IVA, disponibilità, quantità confezione e base prezzo solo quando verificabili.
- Distinzione tra riferimento esatto, compatibilità dichiarata e corrispondenza incerta.
- Distinzione tra marca del prodotto e marca della macchina compatibile.
- Immagine prodotto opzionale, ospitata dal fornitore e usata solo come supporto visivo, mai per matching o classificazione.
- Sessioni dei fornitori create manualmente e conservate solo in locale.
- Gestione accessi locale dalla UI: apre un Chromium dedicato, rileva automaticamente il login manuale, verifica e salva la sessione senza ricevere le credenziali.
- Un lavoro attivo, timeout limitato, nessuna coda o retry automatico, pulizia del browser in ogni esito.
- Batch deterministico in memoria: codici sequenziali, fornitori paralleli per codice, avanzamento, annullamento e conservazione dei risultati completati.
- Fornitori eseguiti in parallelo in context isolati; massimo tre pagine dettaglio concorrenti per fornitore.
- Tempi totali e per fase restituiti dalla API e visibili nella UI per diagnosticare i colli di bottiglia.

Non fanno parte dell'ambito attuale: importazione file, catalog scraping, persistenza dei batch, database, Redis, worker, cloud/VPS, multi-tenancy, autenticazione dell'app, pagamenti, pianificazione e acquisti automatici. Gli adapter agente locali per Tecno Garden ed Errezeta restano esperimenti selezionabili e mai usati come fallback implicito; la ricerca multipla e Kramp sono soltanto deterministici.

## Esperimento agente

L'adapter agente può usare `gpt-6.1-terra` o `gpt-6-astra` tramite Responses API e computer tool. Il modello controlla soltanto la navigazione della ricerca nel Chromium locale; l'estrazione finale dei dati commerciali resta deterministica. La sessione browser rimane isolata e le destinazioni sono limitate a Tecno Garden. Sono vietate interazioni con credenziali, carrello, desideri, account e ordini.

Gli screenshot necessari al controllo del browser vengono inviati all'API OpenAI con `store: false`; possono contenere prezzi e contenuti dell'account visibili nella pagina. La UI rende esplicita questa trasmissione e mostra durata, chiamate e token. L'esperimento non è ancora stato verificato live con una chiave API dell'utente.

## Fatti osservati

Il 28 ottobre 2026 le pagine pubbliche Tecno Garden esponevano ancora:

- login con codice utente e password;
- ricerca generale con placeholder “Cerca prodotto”;
- pagine prodotto sotto `/catalogo-articoli/prodotti/`;
- etichette “Codice Tecno Garden”, “Codici originali”, “Natura” e “+ IVA”.

Le pagine pubbliche dei codici noti confermavano, tra gli altri, il codice Tecno Garden `310300` associato al riferimento `698369` e il codice `520232` associato ai riferimenti originali comprendenti `35061504`. Queste osservazioni non confermano prezzi cliente né disponibilità attuale.

## Regole commerciali

- I codici restano stringhe: non rimuovere zeri iniziali, slash o suffissi senza una regola verificata.
- Prezzo mancante non significa zero; errore di lookup non significa esaurito.
- Un pulsante carrello non prova la disponibilità.
- “Netto” non prova da solo il trattamento IVA.
- La descrizione di una confezione può stabilire la quantità, ma non dimostra se il prezzo è per pezzo o confezione.
- Nessun confronto “più economico” tra originali, alternative e confezioni non normalizzate.
- `unknown`/“non verificato” è preferibile a un'inferenza commerciale non supportata.

## Evoluzione possibile, non richiesta ora

Il secondo fornitore scelto è Granit e verrà valutato tramite browser. Gli adattatori successivi potranno usare browser o API mantenendo lo stesso contratto tipizzato. Se uno di questi sarà Kramp, andrà valutata prima l'API ufficiale e la relativa approvazione; le credenziali webshop non implicano accesso API.

Aggiornamento del 29 ottobre 2026: Granit è stato valutato tramite browser. L'accesso automatizzato ha restituito una verifica Cloudflare/Turnstile esplicita con stato 403 e il challenge è entrato in loop anche nel profilo Playwright persistente; il browser normale dell'utente accede invece senza challenge. Granit è quindi bloccato per l'esperimento Playwright corrente e non deve essere aggirato. Non è esposto nell'applicazione.

Nello stesso giorno Errezeta è stato valutato come alternativa. Il sito pubblico e la pagina di login hanno risposto a Playwright con stato 200 e senza challenge. È stato predisposto un helper di login manuale con storage state isolato. Dopo il login, l'adapter deterministico è stato verificato end-to-end: due offerte per `698369` e una per `35061504`, con prezzi cliente, prezzi base, disponibilità e indicazione “Tasse escluse”. Originale/aftermarket resta sconosciuto quando non dichiarato esplicitamente. È disponibile anche un adapter agente Terra/Astra con la stessa estrazione deterministica finale; la navigazione agente Errezeta non è ancora stata verificata live.

Il 30 ottobre 2026 Kramp ha risposto normalmente a Playwright sia pubblicamente sia dopo login manuale, senza Cloudflare o challenge espliciti. La sessione è salvata in `.auth/kramp.json`. L'adapter deterministico limita i risultati alla griglia principale, escludendo i suggerimenti, e rivela in sola lettura prezzo netto e disponibilità. Le prove live hanno restituito tre offerte per `698369` e due per `35061504`, con dettaglio, riferimenti originali, marchio, confezione e immagini. “Netto” non viene interpretato automaticamente come IVA esclusa e la base prezzo resta non verificata. Non esiste un adapter agente Kramp.

Il 29 ottobre 2026 sono state aggiunte ottimizzazioni conservative: concorrenza limitata dei dettagli, esecuzione parallela dei fornitori, attese basate su evidenza del DOM e blocco delle risorse non necessarie dove compatibile. Errezeta non usa il blocco risorse perché durante la verifica impediva l'inizializzazione affidabile del negozio. Una prova parallela con `35061504` ha impiegato circa 12,5 secondi complessivi preservando le due offerte Tecno Garden e l'offerta Errezeta attese.

Il 31 ottobre 2026 gli adapter deterministici sono stati irrigiditi contro falsi “nessun risultato”: ogni esito deve essere collegato alla query corrente e mostrare prodotti oppure un messaggio zero esplicito; una struttura non riconosciuta produce invece un errore di estrazione. I risultati includono diagnostica strutturata priva di contenuti di pagina o dati dell'account. È disponibile una regressione live manuale e sequenziale (`npm run regression:live`) con baseline di conteggio, separata dai test automatici e dall'uso normale.

Il 31 ottobre 2026 è stata aggiunta la ricerca multipla locale fino a 10 codici. Il job risiede nel processo Next.js, esegue un codice alla volta, interroga in parallelo i fornitori selezionati, espone avanzamento via polling e supporta annullamento con `AbortSignal`. Una prova end-to-end dalla UI con Errezeta ha completato `698369` e `35061504` mostrando due sezioni espandibili con rispettivamente due e una offerta. Un riavvio perde job e risultati perché non esiste persistenza.

## Livello di evidenza

Una precedente esplorazione autenticata remota non equivale a un lookup Playwright locale. Tecno Garden, Errezeta e Kramp sono stati verificati con Playwright locale e sessioni locali sui due codici noti, ma in prove puntuali. Un lookup locale riuscito non equivale a test di affidabilità ripetuti, e nessuno dei due equivale a prontezza produttiva.
