# Ricambi Chiari — Chrome extension progress

## Phase 0 — Assessment and baseline, 2026-12-28

**Status — complete.** This file records the baseline at `main` · `09b9176`. The specification and runbook were already untracked when the assessment started. Read both alongside `AGENTS.md`, the README, the project context and the relevant installed Next.js Route Handlers and TypeScript documentation. This progress file is the only project change.

### Offline baseline

Environment: macOS 26.7.3, x64, Node 22.12.0, npm 11.6.2. Installed versions: Next.js 16.4.3, React/React DOM 19.3.0, TypeScript 5.9.3, ESLint 9.39.5, tsx 4.23.15, Playwright 1.64.1 and OpenAI SDK 7.45.1. The repository has one npm lockfile (v3).

Ran the commands on a temporary copy of the tracked working-tree files with the existing installed dependencies. The main copy included the current generated Next.js type declarations. No private environment files, authentication state or browser profiles were copied. Build telemetry was disabled. The clean typecheck probe used a second copy without generated declarations.

| Check | Observed outcome |
|---|---|
| `npm run lint` | Pass |
| `npm run typecheck` with generated Next.js declarations | Pass |
| `npm test` | 22 passed, 0 failed across 11 test files |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` with `OPENAI_API_KEY` unset | Pass. Static home page and three dynamic API routes. |
| `npm run typecheck` before Next.js type generation | Exit 2. `app/layout.tsx(9,50): error TS2304: Cannot find name 'LayoutProps'.` |
| `node_modules/.bin/next typegen` followed by `npm run typecheck` in the clean copy | Pass. Use this order for a fresh checkout. |

Two additional in-memory probes against the existing code identified gaps outside the passing suite. Kramp classifies the Italian no-match heading for `182004340/10` as `no_matches` when asked about `182004340/1`. Its heading regex can match a query prefix. Also, `parseItalianMoney("quantità 6")` returns 600 EUR cents. The parser assumes the caller has isolated a price label, so selectors must supply verified price text. These probes are synthetic and say nothing about how often either problem occurs live.

The suite covers reference preservation, Italian money, pack and VAT uncertainty, the three product parsers, search outcome text/evidence, loopback origin handling, diagnostic shape, agent URL/key helpers and bounded mapping. It does not exercise rendered supplier pages, API-to-UI flows, real browser cleanup on cancellation, batch failure isolation, extension messaging or worker recovery.

No supplier page was opened and no live search, login helper, AI request or extension install was performed. In particular, `scripts/test-kramp-login.mjs` includes a live search after login. Opening an authenticated copy of the app can also trigger supplier verification via `GET /api/auth-sessions`.

### Existing execution flows

| Flow | Trace from UI to result |
|---|---|
| Single search | [`app/page.tsx`](../app/page.tsx) renders `SearchClient`. Its [submit handler](../app/search-client.tsx#L393) trims/deduplicates lines using `parsePartNumberLines` and sends one code, selected suppliers, method and model to [`POST /api/search`](../app/api/search/route.ts). The route checks loopback origin, JSON, code shape, method/supplier support and shared activity before calling [`runSupplierSearch`](../lib/suppliers/search-runner.ts). The runner selects adapters through the registry and awaits suppliers in parallel. It updates session validity from completed statuses and returns one typed `SearchResponse`. The UI renders supplier status, diagnostics, timings and offer cards, then refreshes session status. |
| Batch | The same handler sends two to ten distinct codes to [`POST /api/batch-search`](../app/api/batch-search/route.ts). The server creates a UUID job and abort controller, stores them on `globalThis`, and returns HTTP 202. It runs codes sequentially and all selected suppliers in parallel for each code using the deterministic adapters. Each completed code adds one response. The UI polls `GET ?id=…` and renders tabs for completed codes. `DELETE ?id=…` signals cancellation. Previous completed codes are retained and the in-flight response is discarded. The batch deadline is ten minutes. |
| Session check and login | [`SearchClient`](../app/search-client.tsx#L278) polls [`/api/auth-sessions`](../app/api/auth-sessions/route.ts) at mount and every two seconds. [The login manager](../lib/suppliers/login-manager.ts#L382) checks for local state files, ages valid status to unknown after ten minutes, and may start the first verification for each configured supplier. Clicking **Verifica ora** sends `PUT`, which starts a headless product-page check. The manager uses supplier-specific evidence, can refresh the saved state, and exposes valid, expired or unknown to the next poll. Configuring or renewing access sends `POST`, opens dedicated headed Chromium, waits for manual login, verifies a known product page, saves storage state and closes the browser. `DELETE` closes the active login browser. Session JSON stays in ignored `.auth/`. The save helper applies directory mode `0700` and file mode `0600`. |

Playwright is the default for all three registered suppliers. The agent route supports Tecno Garden and Errezeta, using Terra or Astra for navigation and the same deterministic detail extraction. The single route rejects agent+Kramp, and batch is deterministic only. Granit has a diagnostic helper and no registered adapter, parser or supplier ID. The README's general statement that agent navigation is limited to Tecno Garden is narrower than the implementation. Errezeta has its own agent and supplier-specific URL policy.

### Reuse and integration boundaries

- **Reusable domain code.** Import [`types.ts`](../lib/suppliers/types.ts) with `import type`. Import the [Tecno Garden parser](../lib/suppliers/tecnogarden-parser.ts), [Errezeta parser](../lib/suppliers/errezeta-parser.ts) and [Kramp parser](../lib/suppliers/kramp-parser.ts) directly. They accept collected labels or typed snapshots, and their runtime imports lead only to [normalization](../lib/suppliers/normalization.ts). Keep the existing matching, raw labels and price and pack uncertainty. A validated connector must supply product/image URLs and commercial labels because the parsers accept them as input.
- **Reusable helpers.** [`search-input.ts`](../lib/search-input.ts) trims references, deduplicates in first-seen order and defines the ten-code limit. The 64-character allowed-character validation currently lives separately in the two API routes. [`search-evidence.ts`](../lib/suppliers/search-evidence.ts) and [`lookup-diagnostics.ts`](../lib/suppliers/lookup-diagnostics.ts) have no Node runtime dependencies. Tecno's pure POST matcher requires request evidence available in Playwright. Kramp's pure heading classifier is currently exported from the Playwright adapter. Extract it to a pure module only when its connector needs it, with a suffix-boundary regression case.
- **Server-side import graph.** `search-runner.ts` imports the supplier registry and login manager. `index.ts` eagerly imports all Playwright and both agent adapters. The deterministic adapters and login manager use `playwright`, `node:fs/promises`, `node:path`, working-directory session paths and local browser lifecycle. The agent adapters add the OpenAI SDK, `OPENAI_API_KEY` and screenshot transfer. The batch route also imports `node:crypto`. `browser-performance.ts` mixes pure timing/concurrency with Playwright routing, and `agent-browser-policy.ts` has helpers that require a Playwright page. Keep those integrations in the server graph and keep session files out of messaging and builds.
- **Smallest UI entry points.** Add connection state beside `SearchClient` in Phase 1. Use the existing submit/result boundary and `SearchResponseBlock` for the one-provider development trigger in Phase 2. The method/supplier selector and access controls can follow actual capabilities in Phase 6. The current status and batch types need targeted additions for extension connection, permissions, per-task progress and recovery. Keep extension sender validation separate from [the local HTTP guard](../lib/http-security.ts), which accepts a missing Origin and treats loopback aliases on the same protocol and port as equivalent.

### Existing limitations and extension risks

- **Failure propagation and recovery.** Structured supplier errors are returned alongside successful suppliers. An unexpected rejected promise in the runner's `Promise.all` rejects the comparison and skips its session updates. Sibling promises can continue after that rejection. A supplier-level exception during parallel detail extraction can also discard offers collected for that supplier. The batch catches a rejection as a job error and keeps previous codes. The single route has a `finally` for the shared lock and no structured catch for unexpected rejection. The in-memory batch slot is replaced by the next batch, and a page refresh loses the UI-held job ID. Restarting Next.js loses the job itself. The preflight lock checks occur before `await request.json()`, so they are not atomic with acquisition. Automatic session checks can start via GET without checking the search flag. These findings come from source inspection.
- **Timing and coverage.** Each code/supplier lookup with a saved session starts its own browser/context and rechecks the supplier session. The slowest supplier controls when the current code appears and when the next code starts. Detail tabs are capped at three in parallel per supplier. The deterministic candidate caps are 30 in Tecno and 50 each in Errezeta and Kramp, with a ten-page pagination bound in Errezeta. Use existing phase timings and the same supplier subset and codes in the later comparison. Phase 0 measured no supplier latency or throughput.
- **Freshness and access.** Require evidence tied to the current query, navigation and owned tab. Tecno's async filter and welcome overlay, Errezeta's public/customer price distinction and paginated cards, and Kramp's dynamic grid and separate suggestions need dedicated fixtures. The existing session checks use heuristics and the adapters can label HTTP 403/429 as an access block without further page evidence. Preserve separate states for permission/access restrictions, expired login, missing data and confirmed empty results. Keep login manual and stop if a restriction appears.
- **Tab ownership and retention.** Chrome lookup state belongs to the current browser profile. A Playwright session does not prove Chrome session validity. Operate only on extension-created tabs, validate messages against origin, tab, frame and current attempt, and pause on redirects outside the allowed workflow. Retained jobs must tolerate service-worker suspension, duplicate events, cancellation and account changes. Persist bounded, scoped state when batch work begins in Phase 7. [Chrome service-worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle).

### WXT feasibility and build isolation

WXT is a plausible fit for a separate TypeScript, Chrome Manifest V3 package under `extension/`. Its documented 0.21 requirements are Node 22+, TypeScript 5.4+ and a compatible Vite peer. Vite 7 and 8 document Node 22.12+ on the Node 22 line. The observed Node and TypeScript clear those published minima. Confirm the exact selected versions, resolved dependency engines and Mac/Windows support in Phase 1. The README's Node 20 option is insufficient for WXT 0.21, and the installed OpenAI SDK also declares Node 22+. No WXT dependency was resolved, installed or built here. [WXT upgrade guide](https://wxt.dev/guide/resources/upgrading.html), [Vite requirements](https://vite.dev/guide/).

Keep the root Next.js app and npm workflow. Start with an isolated extension package, its own TS config and output, and a deterministic npm lockfile strategy that avoids root dependency churn. Root `tsconfig.json` includes repository-wide TS/TSX patterns and root ESLint scans the tree, so Phase 1 must explicitly scope the Next.js checks and keep generated `.wxt` and `.output` out of root checks and Git. Import pure shared files by an explicit path supported by both builds. Validate the built extension's manifest and import graph and run the existing root checks after adding the boundary.

For Phase 1, use scoped external messaging with exact runtime origin checks for the two configured loopback origins, a configured unpacked extension ID and a bounded version handshake. Develop against a single authorized app port and verify both hostname forms. WXT's build mode affects the output directory, so document the verified location after building. Load that folder manually in the intended Chrome profile for later authenticated checks. A WXT development browser can have a separate profile. On Windows the Next.js process must be reachable on that machine's own loopback for this local pilot. [Chrome external messaging](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable), [Chrome match patterns](https://developer.chrome.com/docs/extensions/develop/concepts/match-patterns), [WXT browser startup](https://wxt.dev/guide/essentials/config/browser-startup).

### Supplier matrix

Implementation, offline tests and live observations in this table describe the existing Playwright baseline. All Chrome extension checks remain pending.

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Deterministic + experimental agent | Parser and search evidence pass | Historical README: `698369` yielded 3 and `35061504` yielded 2 via local Playwright. User also tested both agent models on those codes. | No Phase 0 run | Pending | Async filter freshness and promo overlay. Verify visible customer price and pack basis separately. |
| Granit Parts | Diagnostic login helper only | No connector tests | Historical Playwright challenge loop. User reported normal Chrome login worked. Extension feasibility remains open. | Pending | Pending | A challenge or explicit restriction ends the affected lookup. Manual link remains the fallback if restricted. |
| Errezeta Garden | Deterministic + experimental agent | Parser and search evidence pass | Historical README: two offers for `698369`, one for `35061504` via local Playwright. Errezeta agent live verification is undocumented. | No Phase 0 run | Pending | Public versus authenticated price, related products and photo versus manufacturer logo. |
| Kramp | Deterministic | Parser and existing heading tests pass. Extra suffix-boundary probe fails. | Historical README: three offers for `698369`, two for `35061504` via local Playwright. | No Phase 0 run | Pending | Dynamic results, read-only price and stock reveals, related suggestions and uncertain suffix/price basis. |

### Proposed sequence

1. **Phase 1:** Add only the isolated WXT build, runtime-validated version handshake and Italian connection status. Verify Next.js builds and starts with the extension absent. In an offline app instance without configured supplier sessions, manually check that disabling the unpacked extension shows unavailable and re-enabling it restores the versioned connection after refresh.
2. **Phases 2–5:** Prove one Tecno Garden lookup with a shared parser and temporary trigger. Assess Granit separately, with a documented feasibility outcome. Then verify Errezeta and Kramp one at a time with fixtures and operator-initiated comparisons, including stale, empty and expired-session cases.
3. **Phases 6–8:** Unify method switching after the single connectors are proven. Add extension-owned queues, progressive per-supplier results and persistence at the ten-code limit. Test cancellation, resumption and reconciliation before enabling a configurable 40-code extension pilot.
4. **Phases 9–11:** Compare equivalent runs on correctness, time to first useful result and total time. Verify the Windows pilot and make the execution architecture decision from observed evidence.

Phase 0 ends with this baseline. The next manual check is to review this file, including the clean-checkout type generation requirement and the two parser probes. The first Chrome connection check belongs to Phase 1.

## Phase 1 — Extension foundation, 2026-12-28

**Status — complete.** The operator confirmed the install, versioned connection and disable/re-enable checks in their normal Chrome profile. Phase 1 stops at the versioned connection boundary. No supplier connector, supplier permission, tab workflow, search operation, queue, provider refactor or live supplier access was added.

### Scope completed

- Added an isolated npm package under [`extension/`](../extension/) with its own lockfile and TypeScript configuration. It pins WXT 0.21.5, Vite 8.4.6 and TypeScript 5.9.3. The root lockfile and root runtime dependencies are unchanged.
- Added one Manifest V3 background service worker and no content scripts, popup, supplier host permissions or general extension permissions. The pilot bundle is 3.99 kB across `manifest.json` and `background.js`.
- Added the browser-safe shared configuration and protocol under [`lib/extension/`](../lib/extension/). Phase 1 exposes only `PING`; messages include protocol version and a bounded request ID, are capped at 512 serialized bytes and reject extra fields, unknown operations, malformed values and incompatible protocol versions.
- Restricted the pilot manifest to `http://localhost:3000/*` and `http://127.0.0.1:3000/*`. The worker independently requires `sender.url` to resolve to one of those exact origins and rejects a conflicting `sender.origin`. Wrong scheme, hostname or port is rejected by tests. The production-mode manifest contains no `externally_connectable` origins.
- Added a 1.5-second bounded web-app handshake using the fixed extension ID. The response is correlated to the request and reports `browser.runtime.getManifest().version`; malformed, replayed or incompatible responses are not treated as connected.
- Added a small Italian indicator without changing the existing search form or APIs. It reports **Estensione connessa** with version/protocol, **Versione non compatibile**, or **Estensione non disponibile** with a retry action. The unavailable state explicitly leaves Playwright and Agente AI available.
- Added root commands for extension development, build, type-check and focused tests. Root TypeScript excludes the independent extension project; root ESLint continues to check extension source while ignoring only generated `.wxt` and `.output` files. Both generated directories and extension-local `node_modules` are ignored by Git.
- Added a build verifier that derives the Chrome ID from the committed public key, checks the exact manifest surface and scans emitted JavaScript for Node.js, Playwright and OpenAI references. The public key is safe to commit; no private key exists in the repository.

### Stable ID and build outputs

| Item | Verified value |
|---|---|
| Pilot extension ID | `iecaedgjnjaihdmjignbdnkkbkemnmkd` |
| Extension/protocol version | `0.1.0` / `1` |
| Pilot unpacked folder | `/Users/alessandrocarinato/Documents/Projects/price_comparer/extension/.output/chrome-mv3-pilot` |
| Pilot external origins | `http://localhost:3000/*`, `http://127.0.0.1:3000/*` |
| Pilot permissions | none; no host permissions |
| Production output | `extension/.output/chrome-mv3`; no external web origins |
| Configuration source | [`lib/extension/config.json`](../lib/extension/config.json) |

WXT/Vite reserves `local` as a mode name because of `.env.local`; the named WXT mode is therefore `pilot`. WXT appends that mode to the output directory. This is why the manually loaded folder is `chrome-mv3-pilot`, not `chrome-mv3`.

### Commands and observed outcomes

Environment remained macOS 26.7.3 x64, Node 22.12.0 and npm 11.6.2. No live regression, login helper, supplier search or AI request was run. During rendered UI checks, `/api/auth-sessions` was intercepted with an empty synthetic response so the existing automatic session verifier could not open supplier pages.

| Command/check | Observed outcome |
|---|---|
| `npm install --prefix extension` | Pass; generated the independent v3 lockfile and WXT types. 127 packages were initially added. |
| `npm --prefix extension ci` | Pass from the committed extension lockfile; 128 packages installed and WXT types regenerated. |
| `npm run extension:check` | Pass; WXT type preparation and strict extension-local `tsc --noEmit`. |
| `npm run extension:test` | Pass; 8/8 focused connection/protocol tests. |
| `npm run extension:build` | Pass; independent WXT pilot build and verifier. Output 3.99 kB, stable ID correct, exact two origins, no permissions/host permissions, no forbidden bundle references. No Next.js server was running. |
| `npm run extension:build:production` | Pass; independent 3.69 kB build with the same ID and no `externally_connectable` entry, permissions or host permissions. |
| `npm run lint` | Pass after the extension changes. |
| `npm run typecheck` | Pass after the extension changes. |
| `npm test` | Pass; 30/30 across 13 files, including all 22 pre-existing tests. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` with `OPENAI_API_KEY` removed from the process environment | Pass; static home page and the same three dynamic API routes. Next.js loaded the ignored local environment file as usual, but no API or supplier operation ran during build. |
| `npm run start` | Pass after the sandbox granted loopback binding; Next.js 16.4.3 became ready at `127.0.0.1:3000`. |
| Headless no-extension UI check | Pass on both loopback hostnames. The unavailable text and existing search heading rendered, no external request occurred, and the synthetic session route prevented supplier checks. |
| Unpacked MV3 handshake in a disposable Playwright Chromium profile | Pass. The worker URL was `chrome-extension://iecaedgjnjaihdmjignbdnkkbkemnmkd/background.js`; the UI showed `Estensione connessa`, `Versione 0.1.0`, `Protocollo 1`; no external request occurred. The temporary profile was removed. |
| `npm audit --prefix extension --omit=dev --json` | Pass; 0 production vulnerabilities. |
| `npm audit --prefix extension --json` | Exit 1; four high findings in the WXT development dependency path `wxt` → `linkedom` → `htmlparser2` → `domutils`, with no npm fix available. The affected parser is build tooling, is not present in the emitted service-worker bundle and processed no remote or supplier HTML in this phase. Track upstream rather than forcing an unverified override. |

The first WXT build attempt used the reserved mode name `local` and stopped before bundling. Renaming the mode to `pilot` resolved it. The first server/browser launches were blocked by the managed macOS sandbox (`EPERM` loopback bind and Chromium Mach rendezvous); both checks passed when rerun with the narrowly requested execution approval. These were environment constraints, not application failures.

### Existing behaviour and deferred issues

The Next.js build remains independent of `extension/node_modules`; the extension build does not start or import Next.js. The extension graph imports only the small shared browser-safe protocol/config modules. Existing Playwright and AI code, API routes, session management, search controls, supplier types and parsers were not modified. Their offline tests and build pass; live supplier and AI behaviour was deliberately not exercised.

The Phase 0 Kramp findings remain open and unchanged. The `182004340/1` versus `182004340/10` heading-boundary case belongs with the Kramp connector in Phase 5, and price selectors in the supplier phases must continue to isolate verified price labels because `parseItalianMoney("quantità 6")` yields 600 cents. Phase 1 adds no matching or monetary parsing behaviour and makes no claim that either issue is fixed.

### Manual Chrome verification

The operator reported that Chrome loaded the unpacked extension with the expected ID and that both permitted loopback URLs displayed **Estensione connessa** and **Versione 0.1.0**. Disabling the extension and refreshing showed **Estensione non disponibile** with the search form still visible. Re-enabling and refreshing restored the connection.

Windows Chrome validation remains Phase 10. Supplier permissions and authenticated supplier behaviour remain Phases 2–5.

### Next.js security follow-up, 2026-12-28

The operator saw a Next.js DevTools Security Insight for `16.4.3`. With their approval, `next` and the matching `eslint-config-next` were pinned to `16.5.3`. The refreshed root lockfile also resolved `sharp`'s transitive `semver` to `7.8.6`. The production dependency audit (`npm audit --omit=dev`) went from two findings to zero. [Next.js December security release](https://nextjs.org/blog/december-2026-security-release)

- `next typegen`, `npm run typecheck`, `npm run lint` and all 30 offline tests passed.
- The production build and `npm run start` passed from a separate copy with no extension package, environment files or supplier sessions. In disposable Chromium profiles, both permitted origins showed the unavailable state without the extension and the connected state with extension version `0.1.0` and protocol `1`. The normal search form and Terra/Astra controls rendered, the session endpoint reported all three suppliers unconfigured, and the browser made zero external requests.
- The isolated extension type check and both pilot and production builds passed. The pilot manifest verifier confirmed the existing ID, origin list and empty permission lists.
- On the Mac with Node `22.12.0`, `npm install` succeeded with npm `11.6.2`, and `npm ci --offline` succeeded with npm `10.9.0`. The npm `11.6.2` offline clean-install check rejected an optional `@emnapi/runtime` peer with both the original and updated lockfiles. The existing `eslint-visitor-keys` engine warning also appeared on this Node version.

### Current supplier matrix

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Existing Playwright + experimental agent; common extension connection only | Existing parser/evidence plus Phase 1 protocol pass | Historical baseline only; no Phase 1 supplier access | No Phase 1 run | Pending | Extension supplier connector starts in Phase 2; async freshness and price/pack evidence remain. |
| Granit Parts | Existing diagnostic helper; common extension connection only | Phase 1 protocol pass; no connector fixture | Historical Playwright challenge only; no Phase 1 supplier access | Pending | Pending | Feasibility and restriction handling belong to Phase 3. |
| Errezeta Garden | Existing Playwright + experimental agent; common extension connection only | Existing parser/evidence plus Phase 1 protocol pass | Historical baseline only; no Phase 1 supplier access | No Phase 1 run | Pending | Extension connector and authenticated/public-price checks belong to Phase 4. |
| Kramp | Existing Playwright; common extension connection only | Existing parser plus Phase 1 protocol pass; two Phase 0 probes remain open | Historical baseline only; no Phase 1 supplier access | No Phase 1 run | Pending | Connector, suffix boundary and verified price-label handling belong to Phase 5. |

Phase 1 ends here. Phase 2 may begin only on a later explicit request; the next technical target would be one bounded Tecno Garden search, not a provider refactor or batch implementation.

## Phase 2 — Tecno Garden single search, 2026-12-28

**Status — pilot `0.2.1` verified with offline fixtures and a matching authenticated Chrome and Playwright lookup for `698369`.**

### Implementation and scope

- The development UI offers **Cerca Tecno Garden in Chrome (test)** for one valid reference. Its results use the existing offer cards with **Metodo: Estensione Chrome**. The regular Playwright and AI submit flow still uses its existing server routes.
- The pilot extension is version `0.2.1` with protocol `1` and the existing unpacked ID. The one lookup command accepts only a reference from a top-level page at one of the two allowed loopback origins. The request ID identifies the single run and correlates its bounded reply.
- A click requests optional `scripting`, `webRequest` and access to `https://www.tecnogarden.com/*`. The connector opens one inactive tab in the current Chrome profile, checks for visible login or restriction indicators, and uses the portal's existing search form. A passive, tab-scoped listener confirms the filter POST for the current reference before accepting changed catalogue results. Product details are opened sequentially in the same tab, up to 30 candidates within a 60-second run after permission is granted.
- Extraction is scoped to the product block. The connector returns bounded labels and validated same-origin product and image paths, with URL query strings and fragments stripped. The shared Tecno Garden parser interprets references, nature, VAT and package semantics. A missing visible net-price field yields an unknown customer price, and a stock-reveal prompt is kept out of the stock value. Chrome closes the working tab on completion when it can confirm ownership. Selecting the tab or a redirect outside the workflow ends automation and releases the tab.
- The pilot observer uses `webRequest` for the current tab and request only. It retains whether the filter equals the reference and the request's outcome. It sends product labels to the local UI without transferring session data. The production extension build omits the supplier permissions and local messaging entry point. [Chrome optional permissions](https://developer.chrome.com/docs/extensions/reference/api/permissions) · [Chrome webRequest](https://developer.chrome.com/docs/extensions/reference/api/webRequest)

### Offline verification

| Check | Result |
|---|---|
| `npm run lint`, `npm run typecheck`, `npm test` | Pass. 34 tests, including the 30 baseline tests and four new protocol, URL and parser cases. |
| `npm run extension:check`, `npm run extension:build`, `npm run extension:build:production` | Pass. The manifest verifier checked the stable ID, both loopback patterns, and the pilot's exact optional permission set. |
| `npm run extension:test:browser` | Eight cases passed in DNS-disabled, intercepted Chromium. They cover rejection without a gesture before and after permissions are granted, the dedicated-tab catalogue and details, retained list price with a missing net value, stock reveal, a confirmed empty search, stale results, login required, an access block and release on a redirect. The authorized lookup fixtures use a temporary copy with pregranted permissions. |
| Next.js 16.5.3 production build and local UI checks | Pass in a separate copy with no extension package, environment files or supplier sessions. The production view excludes the test trigger. The development view keeps the regular button usable with Chrome absent, disables the Chrome trigger for multiple codes and renders a single synthetic Chrome result through the shared offer UI. |

The browser fixture exposed a stock-label issue where `Verifica disponibilità` could appear as the value. The accented prompt is now recognized as an action, and the fixture checks the resulting value. A real click in a fresh Chromium fixture reached Chrome's native permission request. Accepting, refusing and revoking the permission in the intended desktop profile remains a manual check.

### Follow-up on the first operator run

The operator tried `698369` in `0.2.0`. The app reported `Scheda Chrome non più controllata (0)` after 3.7 seconds, and the extra tab still showed `https://www.tecnogarden.com/`. Offline Chromium reproduced the same error when the form submitted a top-level POST before redirecting to the catalogue. The exact trigger in the operator’s Chrome session remains unverified.

Pilot `0.2.1` handles the form POST and the asynchronous request. A top-level POST to the exact filter endpoint must carry the submitted code and complete with a fresh GET response at the known catalogue route. Both `/catalogo-articoli` and `/catalogo-articoli/` are accepted. Tab activation, an unexpected destination, and a missing tab URL have distinct messages. The extension sends a fixed code for each reason. [Chrome Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs) · [Chrome webRequest API](https://developer.chrome.com/docs/extensions/reference/api/webRequest)

| Follow-up check | Result |
|---|---|
| `npm run lint`, `npm run typecheck`, `npm test` | Pass. The 35 tests cover validation of the new fixed diagnostic reason and compatibility with `0.2.0` replies. |
| `npm run extension:check`, `npm run extension:build`, `npm run extension:build:production` | Pass. The unpacked ID and permitted origins and hosts were verified on the generated manifests. |
| `npm run extension:test:browser` | Pass. Eleven isolated Chromium cases confirm the form redirect reaches product results, a mismatched form POST releases the tab, and selecting the working tab stops the lookup. The catalogue redirect is served over loopback HTTPS using a temporary OpenSSL certificate. Public DNS is disabled in the fixture browser. |
| Next.js `npm run build` and production home | Pass in a separate copy with no extension or supplier sessions. The home page returned HTTP 200 and rendered the regular search button. |

The operator retried `698369` with `0.2.1`. The Chrome lookup reported **Accesso richiesto** after 1.2 seconds with `Sessione scaduta (0)` and no collected offers. **Apri Tecno Garden** opened the supplier site in the same Chrome profile and confirmed that it asked the operator to sign in. The Playwright session in **Gestione accessi** is stored separately.

After the report, all 13 extension tests and all 11 offline Chromium fixtures passed again. The signed-out fixture returned `login_required`.

### Manual comparison for `698369`

After signing in to Tecno Garden in that Chrome profile, the operator completed `698369` on 28 December 2026. The app showed **Metodo: Estensione Chrome**, **Ricerca completata**, and **3 offerte trovate** in 8.7 seconds. The screenshot shows SKU `310300` with manufacturer reference `698369`, list and customer prices, and availability **Disponibile**. VAT and package or price basis were marked **Non verificata** on that card.

The operator then ran **Cerca offerte** for `698369` with Tecno Garden only and **Adapter deterministico**. The operator confirmed that the same three offers matched by SKU across the Chrome and Playwright runs, including displayed prices, references, VAT, package basis and availability.

#### Steps to repeat the comparison

1. Run `npm run extension:build` from the repository. Open `chrome://extensions/` and reload Ricambi Chiari. If it was removed, use **Load unpacked** and select `/Users/alessandrocarinato/Documents/Projects/price_comparer/extension/.output/chrome-mv3-pilot`. The expected ID is `iecaedgjnjaihdmjignbdnkkbkemnmkd`.
2. Log in to Tecno Garden manually in the same Chrome profile. With `npm run dev` active, open `http://127.0.0.1:3000` or `http://localhost:3000` and refresh. Check for **Estensione connessa** and **Versione 0.2.1**.
3. Enter only `698369`, click **Cerca Tecno Garden in Chrome (test)**, and grant the Tecno Garden permission if Chrome prompts. Leave the working tab in the background. Record the displayed fields and elapsed time. Check the net amount, reference, package and stock against **Apri prodotto** on the supplier site.
4. In **Gestione accessi**, confirm the separate Playwright session for the same Tecno Garden account. Select **Tecno Garden** only and **Adapter deterministico**, then click **Cerca offerte** with the same code. Compare count, returned SKU, supporting references, net and list prices, VAT, package quantity and basis, and availability. Record run order and the time of each observation.
5. Also exercise the permission refusal and site-access revocation paths on the unpacked extension. A refusal should stop the lookup before a working tab is opened. Use **Dettagli** in `chrome://extensions/` to manage the granted site access.

### Limitations and supplier matrix

The side-by-side comparison covers one reference. Direct supplier-page verification of VAT and package basis for SKU `310300` is still open. The worker keeps one run in memory. An extension reload or browser shutdown requires a fresh click after closing any leftover working tab. A price label outside the supported Italian display format stays unknown. The documented Kramp suffix and monetary-parser findings remain for their supplier phases.

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Playwright, experimental agent, and single Chrome lookup | Existing parser and protocol tests plus controlled Chrome lookup fixtures passed | Chrome returned three offers for `698369` in 8.7 s. The operator confirmed that all three matched Playwright. | Pending | Pending | Supplier-page VAT and package basis check and desktop permission refusal and revocation. |
| Granit Parts | Existing diagnostic helper | Connector fixtures pending | Historical Playwright challenge | Pending | Pending | Feasibility belongs to Phase 3. |
| Errezeta Garden | Existing Playwright and experimental agent | Existing parser and evidence tests | Historical Playwright baseline | Pending | Pending | Chrome connector belongs to Phase 4. |
| Kramp | Existing Playwright | Existing parser and outcome tests | Historical Playwright baseline | Pending | Pending | Chrome connector and suffix boundary belong to Phase 5. |

Phase 2 ends with the verified Tecno Garden single-search workflow.
