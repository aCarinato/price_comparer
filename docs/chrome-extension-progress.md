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

## Phase 3 — Granit feasibility, 2026-12-28

**Authenticated foreground lookup confirmed.** The operator's `0.3.4` lookup for `698369` returned nine offers in 4.8 seconds and showed prices, VAT, sales units and availability for both cards in the screenshot. The earlier Playwright check encountered a repeated Cloudflare/Turnstile restriction.

### Initial pilot `0.3.0`

- Pilot `0.3.0` adds the development-only **Verifica Granit in Chrome (test)** action for one validated reference. It uses the current Chrome profile and one inactive extension-created tab. Granit remains absent from the Playwright registry, access manager, batch route and AI agents.
- Granit requests only optional `scripting` plus `https://www.granit-parts.it/*`. It does not request cookies, browsing history or Granit request observation. The pilot manifest still declares optional `webRequest` because the preserved Tecno Garden connector needs it, but the Granit permission request does not include it. A Chromium fixture completed Granit with `webRequest` present only as an ungranted optional permission.
- The connector requires positive visible account evidence before submitting the site's own search form. An explicit login control or password form returns `login_required`; absence of both reliable account evidence and a login prompt returns the new `access_unverified` status without searching. Cloudflare/Turnstile, CAPTCHA or explicit access-denial evidence returns `access_restricted` immediately, with no retry or challenge interaction. Search-control, fresh-result, parsing and navigation failures remain technical outcomes and are not relabelled as authentication or restriction failures.
- A permitted run submits only the operator's bounded reference, requires a new document or changed result fingerprint plus the current query, and accepts only a positive empty message or validated same-origin product links. Product pages are read sequentially. The parser preserves supplier code and references, separates list and customer prices, records VAT, brand, packaging and availability only when visible, and keeps classification and price basis unknown without evidence. URLs lose query strings and fragments before messaging; page text, cookies, tokens and credentials are never returned.
- Restriction, login, unverified-access and technical results render through the existing result area. Granit failures include an **Apri Granit** manual link. A restriction tells the operator not to retry the challenge. A successful response uses the existing offer cards and **Metodo: Estensione Chrome**.
- The Phase 2 tab checks were extracted into a small owned-tab lifecycle helper used by both connectors. It creates only inactive tabs, releases a tab if the user activates it or it leaves the allowed workflow, never navigates or closes a pre-existing tab, and closes a still-owned tab at a terminal result. The Tecno Garden browser suite passed unchanged after this extraction.

### Initial offline verification

Environment remained macOS 26.7.3 x64, Node 22.12.0 and npm 11.6.2. The installed Next.js 16.5.3 Server/Client Component, TypeScript and Image documentation was consulted for the touched client boundary and same-origin Granit image configuration.

| Check | Observed outcome |
|---|---|
| `npm run typecheck`, `npm run lint` | Pass. |
| `npm test` | Pass; 41/41 tests. Five Granit tests cover request and reply validation, origin/path restrictions, price-label isolation, status distinctions and commercial parsing. Existing Tecno Garden, Errezeta, Kramp, normalization and API helper tests remain green. |
| `npm run extension:check` | Pass; WXT type preparation and strict extension-local TypeScript. |
| `npm run extension:test` | Pass; 19/19 focused extension protocol, client, Tecno Garden and Granit tests. |
| `npm run extension:build` | Pass. Pilot `0.3.0`, stable ID `iecaedgjnjaihdmjignbdnkkbkemnmkd`, two loopback origins, empty required permissions, optional `scripting`/`webRequest`, and exactly the Tecno Garden and Granit optional hosts. The emitted bundle contains no Node.js, Playwright or OpenAI references. |
| `npm run extension:test:browser` | Pass; 19 DNS-disabled synthetic Chromium cases in total. The 11 preserved Tecno Garden cases cover permissions, results, form redirect, mismatched request, empty/stale/login/restriction/redirect/tab activation. Eight Granit cases cover permission without a gesture, a complete parsed lookup, confirmed empty result, login required, access unverified, explicit restriction and tab activation. Existing tabs remained open; owned tabs were cleaned up or deliberately released. |
| `npm run extension:build:production` | Pass. The 1.80 kB production output retains the stable ID but has no external origins, permissions, optional permissions or supplier hosts. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Pass with Next.js 16.5.3. The home page remains static and the three existing local API routes remain dynamic. No route or supplier operation ran during the build. |

The first Chromium launch inside the managed sandbox ended with the same macOS browser-process restriction seen in earlier phases. The fixture passed after the narrowly approved browser launch. A first synthetic redirect case that aborted the destination before Chrome committed a URL produced a technical timeout rather than a tab-release event; that artificial case was removed from the Granit-specific list because the shared owner already has the preserved Tecno Garden redirect case. Granit still tests user activation and all supplier-specific terminal states.

### Operator check and repair in `0.3.1`

On 28 December 2026 the operator showed the authenticated **Il Mio GRANIT** menu on `/e/home` and nine results for `698369` on `/e/search?q=698369`. The app reported **Accesso da verificare** after 3.1 seconds. Pilot `0.3.0` expected a visible sign-out control. A synthetic account menu based on the screenshot reproduced that status before the connector sent a search.

Pilot `0.3.1` recognizes the visible account badge and opens the storefront's observed search URL in its owned tab after confirming the session. It verifies the new page's heading against the requested reference and reads the displayed cards. The parser captures **Codice**, **Rif. orig.**, the labeled **Lordo** and **Netto** amounts, VAT wording, sales unit and availability. Quantity tiers stay separate from the displayed prices. A validated product link opens the product. Cards with no recognized product link open the same supplier results. Login and restriction checks run on the home and results pages. The account badge is reduced to an access flag inside the extension.

`npm test` passed 42 tests and `npm run extension:test` passed 20. Both type checks, lint, both extension builds and the Next.js production build passed. The DNS-disabled Chromium suite passed 23 scenarios, including 12 for Granit. It covers the new account menu, result cards, partial coverage, missing net prices, a mismatched results heading and restrictions on either page.

### Live result and extraction follow-up in `0.3.2`

In the operator's 28 December 2026 screenshots, `0.3.1` returned Granit products for `698369` in 4.1 seconds with **Risultato parziale** and an observed supplier count of nine. The app showed reference `698369` for articles `33270302` and `715698369`. Their prices and availability were blank in the app even though the supplier displayed both prices, VAT wording, a sales unit and stock. The pack `7154216` appeared in the app with its subtitle as the name. Granit also showed **da richiedere** for `17587698369` and **non più fornibile** for `4004698369`. The screenshots confirm authentication, navigation and product identity for this trial. They show partial field coverage.

Pilot `0.3.2` uses each displayed article code to locate its card across columns and allows a short settling period for prices and stock. It preserves spaced codes and references, recognizes sales units marked **UP: Conf.**, and carries through Granit's request and discontinued stock labels. An explicitly unpriced card keeps an unknown price and the supplier's stock label. The displayed pack quantity is recorded with price basis left unverified.

`npm test` passed 43 tests and `npm run extension:test` passed 21. The 25 DNS-disabled Chromium scenarios include both new Granit regressions for separate commercial columns and delayed commercial fields. Type checks, lint, both extension builds and the Next.js production build also passed.

### Operator retest and diagnostic in `0.3.3`

The operator's 28 December 2026 retest at 16:53 returned nine cards with **Risultato parziale** and **Estrazione prodotti parziale (9)**. It showed the full title of `7154216` and the grouped references of `4004698369`. The visible cards still reported missing prices, VAT, sales units, stock and images. The screenshots establish the discrepancy and leave the structure of the rendered commercial fields unverified.

Pilot `0.3.3` takes one read-only sample in the same authenticated working document when the lookup returns products that can have prices and every price is missing. The service worker's **[Granit] Dati commerciali** line contains the product count, the tab visibility flag, fixed label markers for page and card text and open shadow roots, and a visible-frame flag. A `null` layout indicates that the sample was unavailable. The same-document check ties the report to the lookup, and the Granit permission request remains limited to `scripting` and the Granit host.

Type checks, lint, 43 project tests and both extension builds passed. The DNS-disabled Chromium suite passed all 27 scenarios, including 16 for Granit. The new cases check the fixed markers for page, card and open-shadow text and confirm the diagnostic when the labels are absent. They verify that the sample uses the existing results document with the same two supplier navigations and that the owned tab closes normally. The production bundle excludes the diagnostic.

### Foreground comparison in `0.3.4`

The operator supplied the `0.3.3` worker diagnostic for `698369`. It reported nine products, `tabHidden: true`, empty card and open-shadow label lists, `pageLabels: ["vat"]` and `visibleIframe: false`. The VAT marker is general page evidence with no product association. That sample leaves open whether the missing price and stock fields depend on tab visibility.

The development app offers **Verifica Granit in scheda visibile (test)** with pilot `0.3.4`. It requests one foreground lookup of the entered reference in a newly opened Granit tab with the app tab as its opener. The lookup checks login, restrictions and the requested query before collecting data. Switching to another tab in the same window or opening a different reference releases the working tab. When every expected price is missing, the results stay open for inspection and the worker logs the diagnostic. The original lookup request continues to support background use. The Granit permission request covers `scripting` and the Granit host. [Chrome Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-create)

Type checks, lint, 43 project tests, both extension builds and the Next.js production build passed. All 33 DNS-disabled Chromium scenarios passed, including 22 for Granit. The synthetic search returned prices, VAT, sales units and availability when the working tab was selected. It used Chrome's active-tab state because headless Playwright emulates document focus. Other cases covered a foreground result with missing prices, a restriction, switching away and a changed query.

### Live confirmation and title fix in `0.3.5`

The operator's 28 December 2026 screenshot at 17:26 showed **Ricerca completata** for the `0.3.4` foreground run. The app returned nine offers in 4.8 seconds. The two pictured articles, `33270302` and `715698369`, showed both prices, VAT and shipping excluded, a sales unit of one and immediate stock. Those commercial fields matched the earlier supplier screenshot. The first card showed its photo and used the Service-Order promotion message as its title. The second showed its product title with an image placeholder.

Pilot `0.3.5` excludes the observed promotion text when choosing titles. When the product photo and title have separate links to the same product within a card, the reader can use the photo link as well. The controlled foreground fixture reproduces the promotion link and verifies the product title, product link, image URL and commercial fields. The title fix awaits a live comparison.

Type checks, lint, all 43 project tests, both extension builds and all 33 DNS-disabled Chromium scenarios passed for `0.3.5`.

### Zero-result return to the app in `0.3.6`

In the operator's 28 December 2026 screenshot for `182004340/10`, the active Granit tab showed zero results, a message beginning **La ricerca purtroppo non ha prodotto risultati**, a contact form and a recommendations section. The previous empty-state check accepted the sentence without **purtroppo**, which left this page waiting for a recognized result.

Pilot `0.3.6` recognizes the displayed message. A heading for the requested code with an explicit zero count and the empty-result message completes the lookup before it reads any recommendation cards. For a foreground lookup, the extension selects the initiating app tab in the same window and closes the temporary tab. The app displays **Nessun risultato**. The foreground Chromium fixture covers the observed wording, the slash in the reference, a form and a recommendation, and checks return to the original app tab with another tab open.

Type checks, lint, all 43 project tests, both extension builds and all 34 DNS-disabled Chromium scenarios passed for `0.3.6`. The live zero-result retest is pending.

### Supplier-chosen alternative results in `0.3.7`

In the operator's 28 December 2026 screenshots, Granit kept `35061504` in the URL and displayed a notice that it had searched for `35061508`, with two STIGA belt cards below. The app reported that Chrome had released the working tab. The reader previously expected the standard results heading and could not confirm the alternative-results notice.

Pilot `0.3.7` accepts the notice when it names the requested code and a different valid search code. It reads the offers from that page, then returns to the initiating app tab after a completed foreground lookup. The results keep the requested code, explain which alternative Granit used and display its cards as **Corrispondenza da verificare**. The fixture checks the two distinct cards, their commercial fields, the original app tab and rejection of a notice for a different request. The lookup sends one supplier search for the requested code.

Type checks, lint, all 44 project tests, both extension builds, the Next.js build and all 36 DNS-disabled Chromium scenarios passed for `0.3.7`. The live alternative-results retest is pending.

### Exact manual validation

1. In `chrome://extensions/`, reload the built **Ricambi Chiari** pilot or load `/Users/alessandrocarinato/Documents/Projects/price_comparer/extension/.output/chrome-mv3-pilot`. Confirm ID `iecaedgjnjaihdmjignbdnkkbkemnmkd` and version `0.3.7`.
2. To capture the diagnostic, open the **service worker** link on the extension card and keep its **Console** open. Confirm Granit shows **Il Mio GRANIT** in the same Chrome profile and refresh the app at `http://localhost:3000`.
3. Enter `698369` and click **Verifica Granit in scheda visibile (test)**. Grant the Granit site prompt if shown and leave the new tab selected during the lookup. If all prices are blank in the app, check whether the Granit tab left open shows **Lordo** and **Netto** for `33270302` and copy the **[Granit] Dati commerciali** line.
4. Verify the app shows **GRANIT Filtro aria** for `33270302` and compare the price labels, VAT and stock. Check the pack of six for `7154216`, the image for `715698369`, and the stock labels on `17587698369` and `4004698369`.
5. Search for `182004340/10` from the app. When Granit confirms zero results, verify the working tab closes, the app regains focus and the Granit status reads **Nessun risultato**.
6. Search for `35061504` from the app. If Granit reports `35061508` as its alternative, verify Chrome returns to the app with both offers, the notice naming both codes and **Corrispondenza da verificare** on the cards.
7. If **Accesso richiesto** appears, use **Apri Granit** and sign in at the portal. For **Accesso da verificare** or a technical error, note the **Esito tecnico** code and whether **Il Mio GRANIT** is visible. If **Accesso bloccato** appears, end the extension trial and use the manual link.
8. Confirm pre-existing tabs stayed open on their original pages. On the extension's **Dettagli** page, revoke Granit site access and refuse the next prompt. Confirm that the refusal stops before the Granit working tab opens.

### Supplier matrix

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Playwright, experimental agent, and single Chrome lookup | Existing suites plus all 11 controlled Chrome cases passed again after shared tab-owner extraction | Chrome previously returned three offers for `698369`; operator confirmed parity with Playwright | Pending | Pending | Direct VAT/package evidence and desktop permission refusal/revocation remain open. |
| Granit Parts | Single Chrome foreground lookup with supplier alternatives in pilot `0.3.7` | Protocol/parser tests and 25 DNS-disabled Chromium scenarios passed | `0.3.4` returned nine offers for `698369` in 4.8 seconds. Prices, VAT, sales units and stock matched the supplier for the two pictured articles. | Pending | Pending | The alternative and zero-result returns, title fix and image coverage await live comparison. Playwright historically encountered a Cloudflare restriction. |
| Errezeta Garden | Existing Playwright and experimental agent | Existing parser and evidence tests still pass | Historical Playwright baseline only | Pending | Pending | Chrome connector belongs to Phase 4 and was not started. |
| Kramp | Existing Playwright | Existing parser and outcome tests still pass | Historical Playwright baseline only | Pending | Pending | Chrome connector and suffix boundary belong to Phase 5 and were not started. |

Phase 3 stopped after the Granit pilot.

## Phase 4 — Errezeta Garden, 2026-12-28

**Single Chrome lookup implemented in pilot `0.4.0`. The operator confirmed two authenticated Chrome searches.** In development, **Cerca Errezeta Garden in Chrome (test)** submits one validated reference via protocol 1 and renders results in the existing Italian offer cards. The lookup requests `scripting` and `https://errezetagarden.com/*`, then reuses one inactive tab created for that lookup. A completed lookup closes its owned tab. Chrome leaves the tab open if the operator takes it over. The app supplies **Apri Errezeta Garden** for access and navigation problems.

The connector uses the storefront search route and detail selectors recorded by the Playwright adapter. It checks for visible signed-in account evidence on the home, results and detail pages. The authenticated detail's regular and current prices feed the existing Errezeta parser as separate fields. A displayed list price survives a missing customer price, with a partial result. Visible login evidence returns **Accesso richiesto** and clears the lookup's buffered offers. A confirmed zero result requires the current query, an empty listing and an explicit notice. A restriction ends the lookup and offers the normal portal link.

Chrome follows validated pagination for the same query and keeps distinct product and numeric `id_product_attribute` URLs. For a listed variant, a different SKU on the detail page makes that offer unverified and the result partial. The parser preserves supplier codes, manufacturer references, displayed VAT wording, availability and an explicit pack size. Price basis remains unknown when the supplier gives a quantity without declaring the basis. The Playwright and experimental agent entry points still use the same Errezeta parser. The shared Errezeta empty-state check also recognizes the Italian wording **Non abbiamo trovato prodotti**. The production extension retains its isolated manifest.

### Offline verification

Checks used macOS 26.7.3, Node 22.12.0 and npm 11.6.2. The installed Next.js 16.5.3 Server and Client Components guide and Image documentation were consulted before editing the app. Supplier checks use synthetic storefronts and a temporary Chromium profile.

| Check | Observed outcome |
|---|---|
| `npm test` and `npm run extension:test` | 49 project tests and 27 extension tests passed. Errezeta coverage includes authorized senders, URL and price validation, distinct variants, shared parsing, packaging, and separate empty and login outcomes. |
| `npm run typecheck`, `npm run lint`, `npm run extension:check` | Passed the app and strict extension-local checks. |
| `npm run extension:build`, `npm run extension:build:production` | Pilot `0.4.0`, stable ID `iecaedgjnjaihdmjignbdnkkbkemnmkd`, two loopback origins and the three scoped optional supplier hosts. The production manifest has no external origins, permissions or supplier hosts. |
| `npm run extension:test:browser:errezeta` | 13 DNS-disabled Chromium cases passed. They cover permission without a gesture, two offers across pages with a delayed customer price and pack of six, a missing customer price, a variant/SKU mismatch, public retail and unverified access, expiry on results and after the first detail, confirmed empty and stale results, HTTP 403, a visible challenge and tab takeover. The fixture checks one owned tab and cleanup. |
| `npm run extension:test:browser` | All 49 controlled Chromium scenarios passed on rerun: 11 Tecno Garden, 25 Granit and 13 Errezeta. The first combined run timed out while waiting for the Granit tab in the takeover scenario. |
| Next.js development app with the built pilot | Passed a Chromium smoke check with the session API and supplier pages stubbed. The real button accepted one code, rendered both prices and pack quantity, showed the login interruption with a portal link, and displayed the separate confirmed empty state. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Passed. Next.js 16.5.3 generated the static home page and retained the three dynamic local API routes. |

### Operator verification, 28 December 2026

| Reference | Chrome result | Comparison with signed-in Errezeta |
|---|---|---|
| `35061504` | One offer in 5.0 s, SKU `GG135061504/0`. | The card matched the detail page's SKU, description, photo, compatible codes `640077` and `680079`, list and customer prices, **Tasse escluse** and **DISPONIBILE**. The app showed **Corrispondenza da verificare** for the requested reference. |
| `182004340/1` | Three offers in 6.2 s, SKUs `150507`, `GG182004340/1` and `150508`. | The three SKUs and descriptions matched Errezeta's search suggestions. The app displayed list and customer prices, stock and **Tasse escluse** for all three. Comparing those fields against the supplier detail pages remains open. |

The app marked packaging and price basis **Non verificata** on the pictured offers. The belt page showed an order quantity of one in the picker. Pack size and price basis remain open for live verification.

### Manual comparison for `35061504`

The 29 October 2026 Playwright run recorded one Errezeta offer for this code, with list and customer prices, stock and **Tasse escluse**. The operator later confirmed the Chrome card against the supplier detail page. A current same-account Playwright comparison remains pending.

1. Reload the unpacked pilot in `chrome://extensions/` from `extension/.output/chrome-mv3-pilot`. Refresh the development app and confirm version `0.4.0` and protocol `1`.
2. Sign in at Errezeta Garden in that Chrome profile. Search for `35061504` on the portal and open the detail page for each listed offer. Note the SKU and variant, references, displayed list and customer prices, VAT, pack quantity and declared price basis, plus the stock wording. [Errezeta Garden](https://errezetagarden.com/)
3. Enter only `35061504` in the app and click **Cerca Errezeta Garden in Chrome (test)**. Grant Errezeta site access if prompted. Leave the working tab in the background. Record the status, offer count and duration shown under **Metodo: Estensione Chrome**, and compare each card to the portal by SKU and variant.
4. Verify the Playwright login for the same account in **Gestione accessi**. With only Errezeta Garden selected, choose **Adapter deterministico** and click **Cerca offerte** for `35061504`. Compare all three views side by side. Record which SKU or field differs, the execution order and the capture times. Keep account-specific amounts in the local comparison.
5. In a separate public or signed-out Chrome session, inspect any visible retail price and repeat the extension attempt. Confirm **Accesso richiesto** and **Apri Errezeta Garden** when the portal shows a login prompt. With a valid session, test a code Errezeta explicitly reports as empty and check for **Nessun risultato**. Use an item with explicitly declared packaging for the live pack check.

### Limitations and remaining checks

- Live checks still pending include same-account Playwright parity, signed-out or expired access, an explicitly empty code, and an item with declared packaging and price basis. Desktop permission refusal and mid-run revocation also remain pending.
- The pilot reads displayed HTML and recognizes standalone Italian euro labels. Variants identified only by fragments or interactive selectors require a manual check. The lookup is bounded to 10 search pages, 50 product URLs and 60 seconds. A price with an unverified basis cannot be treated as a per-unit price.
- Repeated reliability and Windows checks remain pending. The next verification is the Errezeta comparison above.

### Current supplier matrix

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Playwright, experimental agent, single Chrome lookup | Existing parser and Chromium fixtures | `698369` returned three Chrome offers. Operator confirmed Playwright parity. | Pending | Pending | Direct VAT/package evidence and desktop permissions. |
| Granit Parts | Single Chrome foreground lookup with supplier alternatives | Existing parser and Chromium fixtures | `698369` returned nine Chrome offers. Operator confirmed fields on two pictured articles. | Pending | Pending | Live alternative and empty returns, title and image coverage. |
| Errezeta Garden | Playwright, experimental agent, single Chrome lookup in `0.4.0` | Shared parser, protocol, and controlled Chromium fixture | Chrome matched the supplier detail for `35061504` (one offer in 5.0 s) and the three suggestions for `182004340/1` (three offers in 6.2 s). | Pending | Pending | Current Playwright parity, live session expiry and empty results, variant links, packaging and desktop permissions. |
| Kramp | Playwright | Existing parser and outcome fixtures | Historical Playwright baseline. | Pending | Pending | Chrome integration and suffix validation belong to Phase 5. |

## Phase 5 — Kramp, 2026-12-28

**Single Chrome lookup implemented in pilot `0.5.0`. The operator confirmed live product coverage for four searches. Net price coverage remains partial.** In development, **Cerca Kramp in Chrome (test)** submits one reference through protocol 1 and renders the shared offer cards. The lookup requests `scripting` and optional access to `https://www.kramp.com/*`. It opens one inactive tab for the search and confirmed product details. The operator can open the normal storefront from **Apri Kramp** when the lookup reports a restriction or access problem.

The connector checks the storefront's existing `isLoggedIn` indicator, which is also used by Playwright. A search requires a fresh document at the requested URL, a heading that echoes the complete reference, and a settled results grid. A grid observed with a different reference stays unverified until its product cards change. A positive empty notice for the requested code and an empty main grid are required for **Nessun risultato**. Suggestions outside the main grid stay outside the offer set. The shared heading check now distinguishes `182004340/1` from `182004340/10` in both Chrome and Playwright.

The Chrome connector uses the storefront's existing read-only controls to reveal net price and stock, with one attempt per field and card. A visible challenge or an HTTP 403 or 429 on a document ends the lookup. Confirmed access failures discard buffered offers. A redirect to the separate login host releases control of the tab and offers the normal manual link. The login host requires no extension permission. The storefront's session data and authenticated pages stay in the browser.

The shared Kramp parser keeps the displayed **Lordo** and **Netto** amounts separate and accepts an amount only from a euro price label. A quantity badge or a crossed-out retail value cannot supply the net price. The parser preserves original and alternative references with their full suffixes, and records **Unità** and **Quantità per confezione** independently. VAT and price basis remain unverified. Only exact SKU or declared-reference equality affects the match label. The official Kramp API is outside this pilot.

### Offline verification

Checks used macOS 26.7.3, Node 22.12.0, npm 11.6.2 and Next.js 16.5.3. The installed Next.js client-component and Image guides were consulted. Supplier fixtures use intercepted traffic in temporary Chromium profiles with public DNS disabled.

| Check | Observed outcome |
|---|---|
| `npm test` and `npm run extension:test` | Passed 55 project tests and 30 extension tests. The new Kramp cases cover full-reference headings, suffixes and leading zeros, original and alternative codes, verified euro labels, packaging, origin and reply validation, and separate access and empty outcomes. |
| `npm run typecheck`, `npm run lint`, `npm run extension:check` | Passed the app and strict extension-local checks. |
| `npm run extension:build`, `npm run extension:build:production` | Pilot `0.5.0` retains stable ID `iecaedgjnjaihdmjignbdnkkbkemnmkd`, the two loopback origins and the four scoped optional supplier hosts. The production manifest has no external origins or supplier permissions. |
| `npm run extension:test:browser:kramp` | 15 Kramp cases passed. The fixture checks the `698369 → 35061504 → 698369` sequence, a heading that updates before its grid, delayed commercial fields, a crossed-out price with no net value, a partial grid, explicit empty and wrong-suffix headings, session expiry, a login redirect, access restrictions, permission without a gesture and tab takeover. The fixture checks one owned tab and rejects any cart or write request. |
| `npm run extension:test:browser` | All 64 controlled Chromium scenarios passed in the combined run across Tecno Garden, Granit, Errezeta and Kramp. |
| Next.js development app with the built pilot | Passed a Chromium smoke check with the session API and supplier pages stubbed. The Kramp button enforced one reference and rendered gross and net amounts, the declared sales unit and package quantity. The app showed separate expired and empty outcomes and provided **Apri Kramp** for the expired session. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Passed with a static home page and the three dynamic local API routes. |

### Operator verification, 28 December 2026

| Reference | Chrome result | Comparison with Kramp's search suggestions and the app cards |
|---|---|---|
| `698369` | Three offers in 21.4 s, partial. | The three SKUs matched Kramp's **Prodotti** list. The cards showed an exact match for `698369`, a single pack for `992352` and a pack of six for `4216WM`. The net field was unavailable on `698369` and `4216WM`. |
| `35061504` | Two offers in 15.7 s, partial. | `FGP013467` and `1350615040LC` matched the products listed by Kramp. Both remained **Corrispondenza da verificare**. The second card preserved references including `135061504/0` and `35061504/0`. The net field was unavailable on `FGP013467`. |
| `182004340/1` | Five offers in 26.5 s, partial. | The five SKUs matched Kramp's **Prodotti** list. The `1820043401` card showed supplier-declared compatibility and the `1134922801` kit showed a pack of two. The net field was unavailable on `FGP406561`. That card also displayed supplier brand headings among its reference codes. |
| `182004340/10` | One offer in 9.1 s, complete. | Kramp listed the same SKU, `1820043401`, with a different result set for this suffix. The app showed both prices and kept the fit label **Corrispondenza da verificare** because the displayed reference is `182004340/1`. |

The operator verified SKU coverage against Kramp's suggestions. The app retained the gross values, stock text and available packaging information when a net field was unavailable.

### Playwright regression, 28 December 2026

The operator reported **Errore di estrazione** for `698369`, `35061504` and `182004340/10` after 4.2 to 5.5 seconds per search. The diagnostic was **Struttura dell'esito non riconosciuta**. Chromium reproduced the failure offline. ASCII quotation marks in the Unicode heading pattern caused Playwright's selector parser to include the `.first()` step in the regular expression flags.

The adapter now checks the rendered heading in the page using the shared full-reference matcher. It waits for the visible result cards to appear or for the grid to clear after an explicit empty notice. The app labels a failed Kramp-only search **Ricerca Kramp interrotta**.

`npm run test:kramp:offline` reproduced the error before the fix and passed five intercepted Chromium scenarios after it. The fixtures returned offers for all three reported codes. They verified delayed cards, a heading split across rendered elements, distinct gross and net values, missing net prices, a declared sales unit and package quantity, and an uncertain match for a different suffix. A stale `/10` grid cleared before an explicit empty `/1` outcome, and an HTTP 429 stopped the search before any product detail request. The test used a temporary empty session file and disabled public DNS. `npm test` passed all 55 tests. Lint, typecheck, the extension type check and the Next.js production build passed.

The 15 Kramp Chrome extension fixture scenarios passed again. A loopback app smoke test with intercepted session and search APIs verified the interrupted, confirmed empty and successful headings, plus an offer with separate prices, a package quantity and an uncertain match.

After the fix, the operator confirmed that the Chrome extension and Playwright returned matching Kramp results.

### Manual checklist for `698369` and `35061504`

1. Reload Ricambi Chiari in `chrome://extensions/` from `extension/.output/chrome-mv3-pilot`. Confirm `0.5.0` and protocol `1` in the development app. Sign in through Kramp in the same Chrome profile. [Kramp Italia](https://www.kramp.com/shop-it/it)
2. Enter only `698369` and click **Cerca Kramp in Chrome (test)**. Grant `www.kramp.com` access if prompted. Leave the working tab in the background. Compare the returned SKUs and references against the signed-in results grid and verify that **Metodo: Estensione Chrome** appears.
3. Use the same button for `35061504`, then repeat `698369`. Check that the heading and offers belong to each search, including the repeat. Compare every `35061504` card by full SKU and reference. A suffix or leading-zero difference without a full matching SKU or declared reference should remain **Corrispondenza da verificare**. Leave out suggestions displayed outside the results grid.
4. On the supplier page, reveal **Netto** and stock where needed. Check those values beside **Lordo**, brand, original and alternative references, **Unità** and **Quantità per confezione** for each SKU. In the app, verify the same account has a valid Playwright session, select only **Kramp** and **Adapter deterministico**, and run **Cerca offerte** for `698369`, `35061504` and `182004340/10` one at a time. Compare counts and fields and record the time and order of each observation. For `/10`, check that an offer displaying only `/1` stays **Corrispondenza da verificare**. The 30 October 2026 Playwright baseline recorded three offers for `698369` and two for `35061504`. Both `35061504` matches in that baseline were uncertain.
5. Test a signed-out session and a code the signed-in portal explicitly confirms empty. Login or unverified access should offer **Apri Kramp**. An explicit restriction should stop the test with **Accesso bloccato**. For a permitted empty search, check **Nessun risultato**. Check desktop permission refusal and revocation from the extension details page. Check that the app and pre-existing tabs stay open.

### Limitations and remaining checks

- Check the unavailable net fields directly in the signed-in storefront and compare prices, stock and packaging with the app. Live session expiry, confirmed empty results and desktop permission checks remain pending.
- The lookup reads the displayed results grid, up to 50 cards and 60 seconds after permission is granted. A larger declared count or missing cards produce a partial result. Packaging and price basis require explicit supplier evidence. Repeated reliability and Windows checks remain pending.

### Current supplier matrix

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Playwright, experimental agent, single Chrome lookup | Existing parser and Chromium fixtures | `698369` returned three Chrome offers and the operator confirmed Playwright parity. | Pending | Pending | Supplier VAT and package evidence and desktop permissions. |
| Granit Parts | Single Chrome foreground lookup with supplier alternatives | Existing parser and Chromium fixtures | `698369` returned nine Chrome offers. Fields matched on the two pictured articles. | Pending | Pending | Live alternative and empty returns, title and image coverage. |
| Errezeta Garden | Playwright, experimental agent, single Chrome lookup | Shared parser, protocol and Chromium fixtures | Chrome matched the supplier detail for `35061504` and three suggestions for `182004340/1`. | Pending | Pending | Current Playwright parity, live session expiry and empty results, variant links, packaging and desktop permissions. |
| Kramp | Playwright, single Chrome lookup in `0.5.0` | Shared parser, protocol, full-reference heading and Chromium fixtures for both paths | Chrome returned the SKUs listed in supplier suggestions for four references. The operator confirmed agreement between Chrome and Playwright after the fix. | Pending | Pending | Missing net prices on four cards, supplier-side field comparison, live session expiry and empty results, and desktop permissions. |

## Phase 6 — Unified execution interface, 2026-12-28

**Status — implemented and verified offline in pilot 0.6.0 with protocol 1. Live comparison pending.** This entry supersedes the earlier development button instructions. No supplier login, live search, AI request or change to a real Chrome profile was performed in Phase 6.

### Implementation and decisions

- Playwright and the two agent adapters already used the same local route. Each Chrome connector already produced a compatible supplier result. The smallest shared boundary is the search request and response. [The providers](../lib/providers/search.ts) keep local single searches on `/api/search`, expose Playwright batch start, polling and cancellation on `/api/batch-search`, and dispatch Chrome through [one client](../lib/extension/client.ts). The supplier parsers, site permissions, navigation, extraction and owned tab code are unchanged.
- [The registry](../lib/providers/capabilities.ts) supplies method, authentication, foreground, version and batch capabilities to the form and local validation. [The Italian UI](../app/search-client.tsx) keeps the reference text and supplier choices across method changes. Only available, checked suppliers run. Entering multiple codes in Chrome or AI leaves the selection intact and requires an explicit switch to Playwright. Terra and Astra remain available for Tecno Garden and Errezeta Garden.
- Playwright stays the default. Its local login controls and session polling are shared with Agente AI. Switching to Chrome hides them, cancels the polling timer and aborts any outstanding status fetch. A server verification already started on the default Playwright screen can finish. Chrome checks portal login during each lookup. **Sito abilitato** reports the extension permission only.
- The [worker](../extension/entrypoints/background.ts) keeps the global lookup lock. The app awaits each selected supplier for one reference in registry order, showing completed cards while the next supplier runs. Granit always runs last in the foreground when selected. The other three use background tabs. Chrome has no multi-code support.
- [Access messages](../lib/extension/access-protocol.ts) add three bounded operations under protocol 1. **Abilita** sends `ENABLE_SUPPLIER` directly from a click for one site's existing optional permissions. `CHECK_SUPPLIER_PERMISSION` only reads grants. For two to four enabled suppliers, **Cerca offerte** sends `AUTHORIZE_COMPARISON` directly from the submit gesture. Chrome checks that gesture through the shared scripting permission. The worker binds the approval to the initiating tab, document, reference and one request ID per selected supplier. Each lookup still passes its own validator and consumes its ID once. The worker checks site access again before collecting, so a revoked permission can fail independently without a deferred prompt. The approval expires after ten seconds of inactivity between requests or on worker restart. It holds no offers.
- The top-level sender, exact origin and port, protocol, message size, exact keys, reference checks and replay protection remain in effect. Manifest permissions and the unpacked ID are unchanged. Compatible earlier pilots can still run one supplier with a direct click, starting at Tecno Garden 0.2.0, foreground Granit 0.3.4, Errezeta 0.4.0 and Kramp 0.5.0. Multiple suppliers and separate permission controls require 0.6.0.
- The local routes check the shared lock after reading the request body. The [server runner](../lib/suppliers/search-runner.ts) isolates exceptions while keeping local suppliers parallel. The client preserves successful offers when a different supplier times out, disconnects or sends an invalid reply. [Headings](../lib/providers/outcomes.ts) consider every supplier, including in the existing batch tabs. **Nessun risultato** requires explicit empty evidence from every supplier. Filtering all candidate products, missing commercial fields, access problems and failed extraction cannot establish an empty comparison. The agents now distinguish filtering from a confirmed empty page in their diagnostics.

### Offline verification

Checks used Node 22.12.0, npm 11.6.2, Next.js 16.5.3 and disposable Chromium profiles with public DNS disabled. The sandbox aborted the initial browser launches. The browser checks passed with permission to launch outside it.

| Command | Observed outcome |
|---|---|
| `npm run typecheck`, `npm run lint`, `npm run extension:check` | Passed. |
| `npm test`, `npm run extension:test` | 64 root tests passed, including the 33 passing extension tests. New coverage includes unsupported combinations, simultaneous requests, supplier rejection, sequential dispatch, malformed and stale replies, disconnects, version gates and aggregate headings. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Static home page and the existing three dynamic local routes built successfully. |
| `npm run extension:build`, `npm run extension:build:production` | Both manifest and bundle checks passed. The pilot has the two loopback origins and four optional supplier hosts. The production extension has no local origins or supplier permissions. |
| `npm run extension:test:browser`, `npm run test:kramp:offline` | All 64 existing Chrome fixture cases and five Playwright Kramp cases passed. |
| `npm run test:search:offline` after both app and pilot builds | The [new fixture](../scripts/test-unified-search.mjs) serves the built home page from disk and intercepts all APIs. Without the extension it verifies method switching, reference and supplier preservation, Astra selection, duplicate submit protection and Playwright batch cancellation. With a temporary pregranted pilot it checks permission gating, narrow layout, stopped Playwright polling, and sequential Errezeta login, Kramp confirmed empty and Granit offer results. It also checks gesture requirements, sender tab, reference, supplier selection and foreground enforcement. |

The initial combined fixture put Kramp's empty text directly in the main container. The connector correctly reported an unrecognized result while preserving Granit's offer. The test now uses the same paragraph markup as the existing Kramp empty fixture. No connector change was necessary.

### Same-account comparison for 698369

1. From the project root run `npm run extension:build`. In `chrome://extensions/` enable developer mode and reload Ricambi Chiari, or use **Carica estensione non pacchettizzata** with `/Users/alessandrocarinato/Documents/Projects/price_comparer/extension/.output/chrome-mv3-pilot`. Check ID `iecaedgjnjaihdmjignbdnkkbkemnmkd`.
2. Run `npm run dev`, open `http://127.0.0.1:3000` and refresh the page. Verify **Estensione connessa**, **Versione 0.6.0** and **Protocollo 1**.
3. Choose **Playwright**, select only **Tecno Garden** and **Kramp**, and check both accounts in **Gestione accessi**. Use **Configura accesso** or **Accedi di nuovo** if needed. Enter only `698369` and click **Cerca offerte**. Record times, statuses and offer details locally before starting another run.
4. Sign in to [Tecno Garden](https://www.tecnogarden.com/) and [Kramp](https://www.kramp.com/shop-it/it) with the same respective accounts in the Chrome profile holding the extension. Select **Chrome Extension**. Confirm that `698369` and only those two suppliers are still selected. Click **Abilita Tecno Garden** and **Abilita Kramp** where shown and grant each site separately. Once both show **Sito abilitato**, click **Cerca offerte**. Leave both working tabs in the background. Tecno Garden should finish before Kramp starts.
5. Check the supplier statuses and **Esito tecnico**. Compare counts and offers by full SKU and manufacturer references against both the Playwright notes and **Apri prodotto**. Check list or gross price, customer or net price, VAT, pack quantity and price basis, availability and uncertain matches. Record missing fields, run order and observation times. Do not treat unknown amounts as zero.
6. For a separate Chrome-only check, sign in to [Granit](https://www.granit-parts.it/), verify **Il Mio GRANIT**, select Granit and enable it. Run the same code and leave Granit's new tab selected until completion. If a restriction appears, stop that supplier and use the manual link. Check that existing tabs retain their addresses.
7. For permission refusal, revoke a site in the extension details, click **Verifica di nuovo** in the app, then refuse **Abilita**. Confirm no working tab opens. Deselect that supplier to run the others. For a mixed result, leave one enabled supplier signed out and one signed in. Verify the login prompt and manual portal link alongside the completed supplier's offers.

### Current supplier matrix

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Playwright, AI, Chrome | Parser, protocol, Chromium and comparison dispatch | Earlier operator parity for `698369` | Pending | Pending | Check price basis, VAT and desktop permission flow. |
| Errezeta Garden | Playwright, AI, Chrome | Parser, protocol, Chromium and combined login case | Earlier Chrome comparison with portal for `35061504` | Pending | Pending | Same-account parity, variants and packaging. |
| Kramp | Playwright, Chrome | Both Chromium paths and combined empty case | Earlier operator parity after the Playwright fix | Pending | Pending | Some net prices were missing. Verify commercial fields on the portal. |
| Granit Parts | Chrome in foreground | Parser, protocol, Chromium and combined offer case | Earlier Chrome run returned nine offers for `698369` | Pending | Pending | Keep tab selected. It can remain open if all expected prices are missing. |

Phase 6 ends here. Native desktop prompts, signed-in comparisons using the new interface and Windows behavior remain unverified. The comparison lives only in the current page and worker. Reloading can interrupt it. Phase 7 scheduling and persistence remain deferred.

## Phase 7 — Progressive batch searches, 2026-12-28

**Status — implemented in pilot 0.7.0, protocol 1. Live batch verification pending.** No live supplier searches, account changes, or AI calls were made during implementation. The operator's earlier single-code comparison of `698369` with Tecno Garden and Kramp showed six offers and a partial heading in both methods. Tecno Garden confirmed three results in each screenshot. The operator reported matching results. This is single-code evidence only.

### What changed

- [Capabilities](../lib/providers/capabilities.ts) and the [provider](../lib/providers/search.ts) route two to ten distinct Chrome references to one extension request. Single-code Chrome still uses the Phase 6 flow, including its original version gates and Granit in the foreground. With multiple codes the form explicitly asks the operator to deselect Granit. Playwright's ten-code batch, local API routes, local sessions and AI execution are unchanged.
- The [batch protocol](../lib/extension/batch-protocol.ts) and [worker](../extension/entrypoints/background.ts) require an exact permitted loopback origin, top-level page, tab, document, protocol, request ID, exact keys, valid references and an allowlisted supplier set. Only `START_BATCH` accepts up to 4 KiB to fit ten Unicode references. Other requests retain the 512-byte cap. The form trims lines and keeps the first occurrence of each identical code. Duplicate or malformed entries on the wire are rejected.
- One submit gesture authorizes exactly the selected product and supplier pairs. The worker asks Chrome to check the gesture through the shared scripting permission synchronously. Site access is enabled separately and checked again before each task. A missing grant opens no supplier tab. There are no retry, add-task or arbitrary navigation commands. Start IDs are consumed in the extension session even after results are cleared. The extension generates the run ID. Each cell has one attempt identified by run, reference index and supplier. The original origin, app tab and run ID are required for status, cancellation and clearing. A new document in the same tab can reconnect.
- The [scheduler](../extension/batch/scheduler.ts) serializes state changes and runs supplier work independently. Its global cap is four and the three supported suppliers can each run one task at a time. Starting delays **after the previous task finishes** are 1 second for Tecno Garden, 1.5 for Errezeta and 2 for Kramp, set in `chromeBatchDelayMs`. These are initial conservative settings, subject to supplier restrictions. A separate lock excludes single lookups, comparisons, permission prompts and overlapping batches while work or cleanup is active.
- [Tab ownership](../extension/suppliers/owned-tab.ts) stays with each connector. A fresh inactive tab per task preserves the current home, access, document and query checks. Reuse would require resetting Tecno Garden's filter listeners and the other connectors' navigation and document guards. There is at most one working tab per active supplier during normal operation. A batch waits for the initial blank tab to finish loading before navigating. The connector closes only its own still-controlled tab. Selecting a working tab releases it. Opening a separate tab for the same site should leave ownership unchanged. The earlier reported Kramp interruption could not be attributed to a separate tab from the error alone.
- Each completed outcome is published independently. The [Italian view](../app/chrome-batch.tsx) polls every 750 ms after the first check, shows an expandable row per code, and reuses the [offer cards](../app/search-client.tsx). Supplier replies are validated against task ID, version, fields, size and supplier URLs before parsing and again on retrieval. Matching, price interpretation and classification are shared with single searches. A guard for a missing regex capture in the Tecno Garden parser allows that parser to compile under the extension's stricter TypeScript settings. No price ranking is added.
- The six counts are disjoint. **Completate** includes success, partial results and confirmed empty searches. **Errori** includes navigation, timeout, extraction or interrupted work. **Da verificare** includes login, access restrictions, permission problems, takeover or closure of a working tab, and skipped tasks for that supplier. The supplier's first affected row explains the interruption. Other queues continue. **Annullate** covers unfinished work on cancellation. The progress numerator counts all terminal tasks. The denominator is distinct references times selected suppliers. **In attesa** and **In corso** account for the remainder. No automatic retries occur. After resolving the issue, explicitly submit only the missing pairs.

### Local lifetime and limits

The pilot adds `storage` for `chrome.storage.session` and `alarms` for a one-minute wake-up while work is pending. The [runtime](../extension/batch/runtime.ts) persists the exact selection, owner, timestamps, claims and bounded connector replies. Short timers handle normal pacing. Claims are saved before any supplier action. The app keeps only the batch ID in tab-scoped session storage. Reloading the same app tab restores the form and results without starting another search. Closing the app tab can leave the authorized batch running without a way to reattach from a new tab.

**Annulla batch** stops dispatch and aborts active connectors. The scheduler ignores late responses and preserves prior outcomes. **Cancella risultati Chrome** removes the retained snapshot. A new batch replaces the last one. Only the last batch is held in the extension session. A 4 MiB snapshot budget reserves space for terminal states. If a reply would exceed the budget its task fails and prior results remain available. No offers are sent to the local search APIs.

On worker wake, waiting queues can proceed with their remaining delay. A previously running task and its remaining supplier queue are marked failed because a new worker cannot establish continued tab ownership. An interrupted working tab may remain open. No old tab is adopted or closed. A 30-minute overall limit stops stale dispatch. Disabling or reloading the extension and restarting Chrome can lose the session. Use one Chrome profile and consistent supplier accounts throughout a run. Clear results before switching accounts. Login is checked for each task. Account identity continuity across manual account changes, reconciliation of orphaned tabs, browser restart and robust recovery remain Phase 8 work.

### Manual verification in the operator's Chrome profile

Use authorized accounts and references. Check the supplier's terms and stop at any restriction. Examples below are test inputs, with no expectation that each supplier stocks every code.

1. From the project root run `npm run extension:build`. In `chrome://extensions/` enable developer mode and reload Ricambi Chiari, or load the unpacked folder `/Users/alessandrocarinato/Documents/Projects/price_comparer/extension/.output/chrome-mv3-pilot`. Check ID `iecaedgjnjaihdmjignbdnkkbkemnmkd`. Run `npm run dev`, open `http://127.0.0.1:3000`, refresh and check **Versione 0.7.0** and **Protocollo 1**.
2. Select **Chrome Extension**. Sign in manually at [Tecno Garden](https://www.tecnogarden.com/), [Errezeta Garden](https://errezetagarden.com/) and [Kramp](https://www.kramp.com/shop-it/it) in that profile as needed. Click **Abilita** for each selected site. **Sito abilitato** confirms permission only. Playwright and the regular Chrome profile maintain separate sessions, so one method may need a login when the other already has access.
3. **Five codes, two suppliers.** Select only Tecno Garden and Kramp. Paste the first five lines below, click **Cerca 5 codici** once and expect five rows and ten tasks. Open the first row as soon as one cell finishes. Verify earlier results are readable while other cells still show **In corso**. Check any partial offers and missing prices against the portal once the run finishes.
4. **Ten codes, all supported suppliers.** Select Tecno Garden, Errezeta Garden and Kramp. Paste all ten lines. Check Granit temporarily and verify the submit button is disabled with an explanation, then uncheck it. Click **Cerca 10 codici** once. Expect ten rows and 30 tasks. Refresh the app tab during the run, keeping the same origin. Check that completed cells remain and progress continues. At the end, pending and running should both be zero and the four terminal counts should sum to 30. Check the distinct suffixes `/1` and `/10`. Clear the retained results after inspection.

```text
698369
35061504
182004340/1
182004340/10
35061508
135061504/0
35061504/0
1134922801
640077
680079
```

5. **One supplier fails during the run.** Repeat the five-code test with two signed-in suppliers. After at least one Kramp result, deliberately close only the next extension-created Kramp tab while it is working. Expect an interruption on that code and **Da verificare** for the remaining Kramp tasks. The prior Kramp result should stay visible and Tecno Garden should continue. For a login case, start a separate two-code test with one supplier signed out. Check **Accesso richiesto** and its manual portal link. Sign in manually before starting a fresh request.
6. **Cancel after partial completion.** Repeat the ten-code selection. Once a cell finishes and others are running, expand the completed row, note its offers, and click **Annulla batch**. Expect **Batch Chrome annullato**, no pending or running work, no further tab creation, and the same completed offers. Wait for tab cleanup and refresh the same app tab. Verify cancelled cells remain cancelled. Click **Cancella risultati Chrome** and refresh again to confirm removal.
7. **Observe tab behavior.** Before a run, open your own supplier tabs and note their addresses. Keep the app selected during the test. Watch for up to three inactive working tabs, one per supplier, closing and reopening between codes. Personal tabs should remain untouched. In a separate test, select a working tab deliberately. The extension should release it and stop that supplier. Leave the released tab open until you verify the extension no longer navigates or closes it. Granit remains available for one code only and its working tab must stay selected.

### Offline checks and observations

Tests used Node 22.12.0, Next.js 16.5.3 and disposable Chromium profiles. The sandbox aborted Chromium on launch, so the browser suites ran outside it with public DNS disabled and synthetic pages. The unified test serves the static Next build from disk and intercepts all local APIs. Temporary copies of the pilot pregrant only the permissions needed by the relevant fixture.

| Check | Outcome |
|---|---|
| `npm run typecheck`, `npm run extension:check`, `npm run lint`, `git diff --check` | Passed. |
| `npm test`, `npm run extension:test` | 73 passed overall, including 42 extension tests. The [nine new tests](../tests/extension-batch.test.ts) exercise validation, two and ten codes, duplicate entries and messages, different concurrency limits, virtual pacing, a delayed supplier, partial multi-offer results, access failures, cancellation, late replies and restoration in a fresh scheduler. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Passed. The static home page and the existing three API routes built successfully. |
| `npm run extension:build`, `npm run extension:build:production` | Both bundle and manifest checks passed. The pilot has the two loopback origins, two scheduling permissions and four optional supplier hosts. The production manifest has no external origins or permissions. |
| `npm run extension:test:browser`, `npm run test:kramp:offline` | All four existing extension connector suites and the five Playwright Kramp cases passed. |
| `npm run test:search:offline` after the app and pilot builds | The [built UI fixture](../scripts/test-unified-search.mjs) passed method switching, the existing Playwright batch cancellation, single Chrome comparison, gesture enforcement, missing permission and duplicate start checks. Ten synthetic codes plus one duplicate produced 30 confirmed empty results, exactly one request per distinct pair, across three queues. The fixture checked progressive rows, narrow layout, cross-tab denial, refresh, explicit clearing, cancellation, stable late status and tab cleanup. In a separate six-task run, Errezeta expired on the second code. Four tasks completed, two required intervention and Tecno Garden finished all three. No Chrome searches reached a server route. |

Early combined browser runs finished 28 of 30 tasks successfully. A trace showed some new blank tabs never completed their first navigation. Waiting for the initial document before navigating a batch tab resolved this in subsequent controlled runs. No task was retried. The gesture fixture also avoids Playwright interaction while automatic requests are being sent and confirms that the page has no user activation for the automatic batch attempt. Synthetic empty results exercise task execution. Multi-offer and partial data are covered separately by scheduler and connector fixtures.

### Current supplier matrix

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Background batch and existing single methods | Ten-code run, expiry isolation and connector suite | Earlier single-code parity, batch pending | Pending | Pending | Check pricing basis and permissions in the operator profile. |
| Errezeta Garden | Background batch and existing single methods | Ten-code run, mid-batch expiry and connector suite | Earlier single-code portal comparisons, batch pending | Pending | Pending | Verify variants, packaging and session expiry. |
| Kramp | Background batch and existing single methods | Ten-code run, cancellation, both connector suites | Earlier single-code parity, batch pending | Pending | Pending | Check missing net prices and avoid selecting working tabs. |
| Granit Parts | Supervised foreground single-code Chrome only | Combined comparison, connector suite and batch rejection | Earlier single-code offer check | Pending | Pending | No reliable unattended workflow. A tab with missing prices may remain open. |

Phase 7 stops here. The next step is the operator's five-code check above. Phase 8 recovery hardening has not started.

## Phase 7B — Dedicated Chrome execution window, 2026-12-29

**Step 8B in the runbook. Pilot 0.7.1, protocol 1.** Implemented as an opt-in for batches. The operator confirmed the separate-window batch and page refresh in desktop Chrome.

The operator confirmed the Phase 7 five-code test with Tecno Garden and Kramp in the original window. In another test, selecting the temporary tabs during a three-code, three-supplier run yielded five completed tasks and four needing intervention. That illustrates the takeover rule behind this change. Neither test exercised the new separate window.

### Implementation and safety

- The [app](../app/search-client.tsx) shows **Finestra di ricerca · test** for multi-code Chrome input. **Finestra attuale** is the default and preserves the 0.7.0 request shape. **Finestra separata** requires 0.7.1 or later. Reloading the original app tab restores the active choice. A failed window launch ends the attempt without silently switching modes. Start a fresh batch explicitly to try the other mode.
- The [protocol](../lib/extension/batch-protocol.ts) allows only the optional `executionMode` value `separate` on a valid start. The user gesture, authorized origin and top-level sender, reference and supplier checks, one-use start ID, individual site grants and existing limits remain in force. The app supplies no window IDs, tab IDs, destination URLs or focus instructions. Separate execution rejects incognito senders. A normal window shares the initiating regular profile's supplier sessions. The extension does not read or transfer cookies or credentials.
- The [scheduler](../extension/batch/scheduler.ts) retains the original app origin, tab and app window in `owner`. The execution window ID, progress tab ID and Chrome document ID are stored separately while the window is bound. This uses the existing session snapshot. One scheduler still handles all queues, task IDs, pacing, cancellation and results. The only change to dispatch is the target window and the check that its progress document is still present. The same three background connectors and ten-code limit apply. Granit remains supervised, single-code and foreground only. Playwright and AI are unchanged.
- The [window manager](../extension/batch/execution-window.ts) requests a normal, non-minimized window with `focused: false`. Its initial tab loads the bundled [Italian progress page](../extension/entrypoints/progress/index.html). Supplier tabs open inactive. There is no repeated focus or selection enforcement. The progress page receives counts and supplier names through validated internal messages. It receives no product codes, prices or account data. Worker notifications trigger updates. No heartbeat or persistent page connection is required. The app retains the offers and controls for the user through the existing batch API.
- **Torna a Ricambi Chiari** makes one focus request. The worker waits up to five seconds for a fresh authorized status poll from the original application tab before selecting it. This avoids reading arbitrary tab URLs and does not navigate another tab if the app has closed. A suspended or heavily throttled app may require a manual return. The progress page can also cancel its own batch. An unrelated copy of the page cannot read counts, cancel or request focus.
- The browser can finish creating a window after cancellation. In that case the scheduler closes only the verified progress tab and dispatches no work. Normal cleanup waits for active collectors to finish releasing their resources. [Supplier tab ownership](../extension/suppliers/owned-tab.ts) ends on activation, movement to another window, closure or unexpected navigation. Only that supplier stops. A revoked permission stops that supplier under the existing checks. If ownership or the destination cannot be verified, a tab may be left open for manual inspection.
- Closing the execution window, closing or moving the progress tab, or navigating it away interrupts the batch. Completed results remain available. No replacement window opens automatically. If Chrome selects a supplier tab as a consequence of closing the progress tab, that tab can be released and left open. On worker wake the exact progress document, frame, extension URL, regular profile, window and tab must match before more work can be dispatched. Missing proof ends the run. Interrupted attempts are never replayed. Full restart recovery, orphan reconciliation and resilience to desktop sleep remain outside Step 8B.

### Permissions

No additional manifest permissions are required. The pilot still uses `storage` and `alarms` plus the original optional supplier hosts, `scripting` and Tecno Garden's `webRequest`. The [Chrome Windows API](https://developer.chrome.com/docs/extensions/reference/api/windows#method-create) supports a normal unfocused window. The [Tabs API](https://developer.chrome.com/docs/extensions/reference/api/tabs#permissions) provides tab creation, selection, movement events and removal without broad browsing access. [Runtime context inspection](https://developer.chrome.com/docs/extensions/reference/api/runtime#method-getContexts) verifies this extension's own document and requires Chrome 116 or later. A stored window ID alone cannot authorize adoption or cleanup. No broad `tabs`, `cookies`, `history`, `webNavigation` or new host grant was added.

### Manual result — 2026-12-29

The operator reported that **Finestra separata** worked for `698369`, `35061504`, `182004340/1`, `182004340/10` and `35061508`. The batch continued successfully after refreshing the app page. The report covered the batch as a whole and did not specify individual suppliers or offer counts.

**Cancellation after partial completion.** The screenshot shows **Finestra separata** and **Batch Chrome annullato** for the same five codes across Tecno Garden, Errezeta Garden and Kramp. Of 15 searches, 7 completed and 8 were cancelled. None were waiting, running, in error or awaiting verification. Completed offers remained available. The operator confirmed that a new batch could start and that the older results were still visible and easy to clear with **Cancella risultati Chrome**.

The screenshot shows a product result above the cancelled batch. A single-code lookup can appear there while the app retains the batch. A new multi-code Chrome batch should replace the previous batch in the same app tab. The screenshot does not establish whether two batches were visible together. Working-tab cleanup and whether any search started after cancellation remain unconfirmed in this manual test.

### Desktop Chrome checklist

Use only authorized supplier accounts. Respect restrictions and stop the affected supplier if challenged. For a fair comparison use the same profile, supplier accounts, codes and order in both modes. Keep Granit and Errezeta Garden unchecked for these two-supplier tests.

1. From the project root run `npm run extension:build`. In `chrome://extensions/` enable developer mode and reload Ricambi Chiari, or load the unpacked folder `/Users/alessandrocarinato/Documents/Projects/price_comparer/extension/.output/chrome-mv3-pilot`. Confirm ID `iecaedgjnjaihdmjignbdnkkbkemnmkd`. Run `npm run dev`, open `http://127.0.0.1:3000` in a regular Chrome window and refresh. Check **Estensione connessa**, **Versione 0.7.1** and **Protocollo 1**.
2. Sign in to [Tecno Garden](https://www.tecnogarden.com/) and [Kramp](https://www.kramp.com/shop-it/it) in that profile. In the app select **Chrome Extension**, check only **Tecno Garden** and **Kramp**, and use **Abilita** for each site if prompted. Paste these five lines.

```text
698369
35061504
182004340/1
182004340/10
35061508
```

3. **Current-window baseline.** Under **Finestra di ricerca · test**, select **Finestra attuale**. Click **Cerca 5 codici** once. Expect five rows and ten logical tasks. Working tabs should appear in the app window. Leave them inactive. Expand rows as they finish and record statuses and offer counts.
4. **Separate window and normal work.** With the same codes and suppliers, select **Finestra separata** and click **Cerca 5 codici**. Look for a normal, non-minimized Chrome window with **Ricambi Chiari** and **Ricerca in corso** selected, plus up to two inactive supplier tabs. Record whether your OS kept the original window focused. Continue typing in a personal tab in the main window. No new supplier tabs should appear there. Inspect the progress page without selecting a supplier. Check the two counts, then click **Torna a Ricambi Chiari**. Refresh the original app tab during the run. Verify progress continues with the same ten tasks. After completion the empty execution window should disappear. Compare results with step 3.
5. **Manual minimisation.** Start another separate-window run and minimise only the execution window using the OS control. Monitor progress in the app for at least one completed task. Restore the window if still present, leaving the progress tab selected. Record any delay, premature focus change, missing commercial field or timeout. This is a desktop experiment. There is no automatic minimised mode.
6. **Cancellation.** Start another run, wait for several searches to finish while at least one is still running, then use **Annulla batch** on the progress page. Confirm the app shows **Batch Chrome annullato**, completed results remain available and no additional searches start. Verify that the extension closes its working tabs. Refresh the original app tab and confirm that results remain and cancelled tasks stay cancelled. Start a new batch and verify that searches begin. Repeat using **Annulla batch** in the app.
7. **Window closure.** Start another run and use the OS close control on the execution window only once a cell finishes. Expect **Batch Chrome interrotto**, no recreation and no further dispatch. Check earlier results in the app. Repeat by closing just the progress tab. A released supplier tab may remain. Close it yourself after checking that no further actions occur.
8. **Personal tabs and takeover.** Start a separate-window run, open a personal tab in that window, note its address and reselect the progress tab. Let the run finish. Only the personal tab should remain in that window. Repeat with cancellation. In a separate run, deliberately select a supplier tab or drag it to the main window. That supplier should stop with **Verifica necessaria**, the moved or selected tab should remain untouched and the other supplier should continue. Use **Cancella risultati Chrome** before switching accounts.

### Verification and remaining limits

Checks used Node 22.12.0, Next.js 16.5.3, WXT 0.21.5 and disposable headless Chromium profiles. The sandbox aborted Chromium on launch. Browser checks ran with permission outside the sandbox using disabled public DNS, synthetic pages and intercepted local APIs. The pilot copy used for window fixtures pregrants the existing optional lookup permissions. The test harness initially blocked the bundled progress script and stylesheet. Its network handler now allows the test extension's own packaged resources. External supplier requests still use fixtures.

| Command | Observed outcome |
|---|---|
| `npm run typecheck`, `npm run extension:check`, `npm run lint`, `git diff --check` | Passed. |
| `npm test`, `npm run extension:test` | 79 passing root tests, including 48 extension tests. The [scheduler fixtures](../tests/extension-batch.test.ts) exercise opt-in validation, older-version gating, cancellation during window creation, failed creation, delayed callbacks, cleanup after collectors finish and rejection of a stale progress document after simulated worker restart. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Built the static home page and the existing three API routes. |
| `npm run extension:build`, `npm run extension:build:production` | Passed the ID, permissions and bundle checks for pilot and production. The production manifest still has no external origins or permissions. |
| `npm run test:search:offline` | Passed the [unified UI fixtures](../scripts/test-unified-search.mjs), including Playwright batch cancellation, AI selection, single Chrome comparison, current-window 30-task baseline, and the [new window cases](../scripts/test-execution-window.mjs). The dedicated window completed five codes across two suppliers, kept the original tab in control after refresh, ran three queues concurrently, displayed expiry, returned to the app, rejected a copied page and supported cancellation from both pages. Closing the window or progress tab, navigating the progress tab away and selecting or moving a working tab were exercised. Personal tabs survived completion and cancellation. An empty execution window closed after cancellation. |
| `npm run test:search:offline -- --windows-only` | The focused window fixture also passed independently. It uses the two previously built artifacts. |
| `npm run extension:test:browser`, `npm run test:kramp:offline` | Existing Chrome supplier suites and five offline Playwright Kramp cases passed. |

The browser checks establish tab placement, active-tab state, message boundaries and cleanup in controlled Chromium. They do not establish native foreground behavior on macOS or Windows, speed under minimisation, continued execution through sleep, desktop permission prompts or authenticated commercial parity. The initial setting requests an unfocused normal window. Chrome and the operating system control actual focus. Manually minimising it may affect timing. No automatic minimisation or focus correction runs. A personal or released tab keeps its window open by design.

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Both batch modes | Concurrent queues, two-supplier completion and existing single suite | Original five-code test confirmed. Separate-window cancellation retained 3 completed searches, including 1 partial result. The other 2 were cancelled. | Pending | Pending | Compare price basis and background timing. |
| Errezeta Garden | Both batch modes | Three concurrent queues, expiry on progress page and existing single suite | Original-window results reported. Separate-window cancellation retained 3 completed searches. The other 2 were cancelled. | Pending | Pending | Check commercial fields and expired sessions. |
| Kramp | Both batch modes | Two-supplier completion, takeover, movement and existing connector suites | Original five-code test confirmed. Separate-window cancellation retained 1 partial result for `698369`. The other 4 searches were cancelled. | Pending | Pending | Check net prices and background timing. |
| Granit Parts | Supervised foreground single only | Existing foreground suite, comparison and batch rejection | Earlier single-code checks | Pending | Pending | Excluded from both batch modes. |

Desktop checks still open include comparing offers between modes, observing window focus, minimising the window, confirming cancellation from both controls and checking window closure and personal tabs. Phase 8 remains deferred.

## Phase 8 — Reliability and recovery, 2026-12-29

**Step 9 · pilot 0.8.1 · protocol 1 · implemented, partial desktop verification, Windows pending.** The default remains ten distinct codes. Automated checks used synthetic data, including the 40-code tests. The operator’s separate-window login recovery test is recorded below. The earlier 0.7.1 test covered app refresh and cancellation with seven completed and eight cancelled cells.

### What changed

- [Scheduler](../extension/batch/scheduler.ts) and [runtime](../extension/batch/runtime.ts) keep the original independent queues, serialized writes, fresh working tabs and one claim per supplier at a time. The global cap remains four, with at most three supported background suppliers. Delays after a result remain 1 s for Tecno Garden, 1.5 s for Errezeta Garden and 2 s for Kramp. Playwright, AI and Granit’s supervised single search keep their existing paths.
- [Batch protocol](../lib/extension/batch-protocol.ts), [client](../lib/extension/client.ts) and [background entry point](../extension/entrypoints/background.ts) add explicit resume and revision-aware status. [Configuration](../lib/extension/config.json), [capabilities](../lib/providers/capabilities.ts) and [provider validation](../lib/providers/search.ts) share the pilot limit. [Package](../extension/package.json) and [lockfile](../extension/package-lock.json) identify 0.8.1. No new dependencies, permissions, remote scripts or application origins.
- [Execution window](../extension/batch/execution-window.ts), [progress HTML](../extension/entrypoints/progress/index.html), [progress script](../extension/entrypoints/progress/main.ts) and [working-tab guard](../extension/suppliers/owned-tab.ts) check ownership and handle interruption. The new private [preparation page](../extension/public/preparing.html) gives each new batch tab a unique local starting URL before supplier navigation where Chrome supports context inspection. It has no scripts or commercial data. A blank URL alone can be hidden from the extension during early cancellation.
- [Batch UI](../app/chrome-batch.tsx), [search form](../app/search-client.tsx), [styles](../app/page.module.css) and [README](../README.md) explain recovery in Italian. The checklist below covers the two existing execution modes. [Scheduler tests](../tests/extension-batch.test.ts), new [storage fixtures](../tests/extension-storage.test.ts), [unified browser fixtures](../scripts/test-unified-search.mjs) and [execution-window fixtures](../scripts/test-execution-window.mjs) cover the changes.

### Authority and task outcomes

A start still requires a Chrome-checked gesture, exact top-level application origin and port, sender document, original tab and window, permitted suppliers, a validated ordered set of references and an unused request ID. The worker persists claims before supplier I/O. The same task ID always refers to one cell. A stop request from the verified owner can prevent navigation while a claim is being saved. Cancelling aborts collectors, preserves already committed outcomes and rejects late completions. A second batch cannot start while old collectors are draining. A stuck collector has a three-second grace period after abort. Uncertain cleanup is flagged for manual review.

| State | Meaning and recovery |
|---|---|
| In attesa / In corso | Untouched pending work / persisted claim. An unaffected queue can keep going after a worker wake, subject to ownership, pacing and time limits. |
| Completata | Success, partial extraction or confirmed no matches. Offers are preserved. No replay. |
| Interrotta | The worker cannot prove how far a claimed operation got. Verify manually. Repeated status checks never issue the query again. |
| Sospesa | Never started. Eligible cells are listed by supplier and reference once other queues stop. Only **Riprendi ricerca** can dispatch them. Expired and storage-error batches require a fresh selection. |
| Verifica necessaria | Login, access restriction, lost permission, released or closed tab and skipped cells for that supplier. Check the first affected row. Restrictions, takeover and permission loss never enter resume. |
| Annullata | Explicit cancellation is final, including suspended work. **Cancella risultati Chrome** clears the snapshot. |
| Errore / Risultato non salvato | A search failure / a response that exceeded the remaining snapshot budget. Neither is evidence of no products. |

**Riprendi ricerca** requires a fresh gesture in the original app tab and the displayed revision. Its request carries no supplier list, URLs, window IDs or product codes. The worker derives eligible cells from the saved grant and preserves the original mode, batch ID, deadlines, completed results and spent attempts. No automatic replay. A stale revision cannot resume another selection.

**Account continuity.** Tecno Garden’s access controls, Errezeta’s signed-in links and Kramp’s login flag indicate session state. The available fixtures establish no stable visible account identifier for those three connectors. The app warns that account continuity is unverified and asks the operator to confirm the same accounts before resuming. A login prompt leaves its own result in the row until an explicit retry. Never-started work can resume after manual login only if that supplier had no earlier offers. Otherwise the remaining queue requires intervention. An account switch entirely between checks can go undetected. Cancel, clear all retained results and start a fresh run when switching accounts. No credentials, account identifiers, cookies, tokens or MFA data were added.

### Recovery behaviour matrix

| Interruption | Finestra attuale | Finestra separata |
|---|---|---|
| Refresh original app at the same origin | Restore the saved ID, selection, progress and offers. | Same. Existing progress window stays bound. |
| Temporary messaging loss | Read-only polling retries. After three missed polls use **Riconnetti ricerca** in the original tab. | Same. The verified progress page can still cancel. |
| Second app instance or copied ID | Cannot read, cancel, resume or clear the original batch. | Same. A copied progress page also has no authority. |
| Close, replace or detach original app tab | Stop and purge the inaccessible run, including completed data. Reopening requires a new search. | Same. Clean up verified working and progress tabs. Keep personal tabs. |
| Close original app window | Stop and purge. | Stop and purge even if the dedicated window remains open. |
| Worker suspension or termination | Keep completed cells. Mark in-flight claims interrupted and suspend untouched work on the affected queues. Continue unaffected queues. | Same only after verifying the exact progress document, tab, frame, window and regular profile. Otherwise stop dispatch. |
| Creation timeout, closed during creation, missing progress script or worker loss before binding | No dedicated window. | Suspend untouched work. No automatic fallback or new window. A late verified page is cleaned up when its callback survives. A worker lost before binding can leave an unverified tab. |
| Close execution window | Closing the app window loses its batch. | Interrupt in-flight work, suspend pending work, preserve completed results in the app. Only explicit resume can open a replacement. |
| Close, move, reload or navigate away from progress tab | No progress tab. | Stop. A reload replaces the document. Chrome’s loading event cannot prove intent. Do not adopt or close the replacement. Return to the app and check the remaining list. |
| Select, move, close or unexpectedly navigate a working tab | Release it and stop that supplier. Others continue. | Same. User-created and released tabs survive cleanup. |
| Retry after manual login | **Riprova ricerca** updates one eligible supplier and code in its existing row. | Same, with a new dedicated window for the one search. |
| Supplier login expires, permission revoked or access restricted | Stop the affected queue. Apply the account and access rules above. | Same. Progress shows counts and supplier names only. |
| Cancel from app | Stop dispatch, abort active work, retain finished cells. | Same. Cancellation from the verified progress page has the same effect. |
| Manual minimisation, focus loss or slow rendering | No focus-based expiry. Existing bounded connector deadlines still apply. | Same. Normal unfocused launch remains the default. **Torna a Ricambi Chiari** makes a single focus request after a fresh owner poll. |
| Laptop sleeps and wakes | Reconcile persisted claims on worker restart. On wake check the elapsed 30-minute dispatch limit. | Same, with progress identity verification. No guarantee that requests or timers ran during sleep. |
| Extension disabled, updated or reloaded, or full Chrome restart | Session data is lost. A stale app ID is rejected. Start explicitly. | Same. Close leftover tabs manually. No automatic restart. |
| Storage exception | Stop dispatch and abort active work. Keep available results in memory and attempt a guarded terminal write. | Same, including cleanup of verified resources. |

The local app has no authenticated user identity that could safely transfer control to a new tab. A copied tab-scoped ID alone is insufficient. Closing the owner therefore deliberately sacrifices results. A single-code lookup can coexist with a retained Chrome batch. Starting another multi-code batch replaces the old one. A reused window ID alone never authorizes control or cleanup. The scheduler removes individual verified tabs, never an entire user window. If ownership is uncertain, inspect and close any remaining working tabs manually before resuming.

### Storage, messaging and measurements

Only the latest run is kept in [Chrome session storage](https://developer.chrome.com/docs/extensions/reference/api/storage?hl=en#property-session). The app keeps its ID in tab-scoped sessionStorage. The worker uses short scheduling timers and a [Chrome alarm](https://developer.chrome.com/docs/extensions/reference/api/alarms#device-sleep) for recovery. Dispatch and resume are limited to 30 minutes from the original start. Retention expires two hours from start via alarm or reconciliation. A sleeping device can delay cleanup. The bounded session ledger keeps up to 4,096 used start IDs, including after clearing a batch. Further starts fail closed until a new extension session. Closing the owner, clearing, expiry or replacement drops the snapshot. No durable archive was added.

Unchanged status requests send the previous revision and receive a validated acknowledgment with batch ID and revision. Changed or restored snapshots still undergo full task, supplier, reply, URL and size validation. The progress page receives counts and supplier names, with no product or account fields. Default start messages allow 4 KiB, opt-in 40-code starts allow 16 KiB, and controls retain the 512-byte cap. The 4 MiB batch budget reserves 8 KiB for terminal updates. An oversized result receives its own storage diagnostic and earlier results stay intact. If a full session write fails the runtime attempts a small marker to prevent stale dispatch and the scheduler tries to save a stopped snapshot. If Chrome rejects all writes, the latest changes can be lost when the worker dies.

Synthetic measurements below are UTF-8 bytes of JSON from `tests/extension-storage.test.ts`, using 40 references × 3 suppliers and a missing price on each task. Stored bytes include the owner and final snapshot. They exclude Chrome’s internal storage overhead, replay IDs and any separate keys. Mean offer size refers to the retained raw product, rounded to the nearest byte. The full poll includes the response envelope.

| Mode | Offers per task | Tasks retained / over limit | Batch bytes | Stored bytes | Largest task reply | Mean offer | Full poll | Unchanged poll |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Current | 3 | 120 / 0 | 151,384 | 151,460 | 1,090 | 281 | 151,524 | 188 |
| Separate | 3 | 120 / 0 | 151,411 | 151,487 | 1,090 | 281 | 151,551 | 188 |
| Separate, long Unicode descriptions | 30 | 100 / 20 | 4,168,411 | 4,168,487 | 41,600 | 1,373 | 4,168,551 | 188 |

The representative fixture retained 360 offers. The stress case retained 3,000 offers and flagged 20 cells. A changed poll can still approach 4 MiB and storage writes still serialize the current snapshot. The large fixture is a capacity check. It makes no claim about real supplier latency, live account continuity or pricing accuracy.

### Manual desktop verification

Use a regular test profile, authorized accounts and permitted references. Keep personal work out of any window you plan to close. Stop a supplier test if access is challenged. See the recorded verification below for the desktop checks already exercised. Windows verification remains pending.

1. **Five codes.** From the project root run `npm run extension:build` and `npm run dev`. In `chrome://extensions/` enable developer mode and reload Ricambi Chiari or load `extension/.output/chrome-mv3-pilot`. Open `http://127.0.0.1:3000`. Verify ID `iecaedgjnjaihdmjignbdnkkbkemnmkd`, **Versione 0.8.1** and **Protocollo 1**. Sign in on the supplier sites using the same profile. Select **Chrome Extension**, Tecno Garden, Errezeta Garden and Kramp. Leave Granit unchecked. Use **Abilita** if prompted. Paste the first five lines below, select **Finestra attuale** and click **Cerca 5 codici** once. Check five rows, 15 cells, independent updates, no duplicate offers and no more than one active tab per supplier. Repeat with **Finestra separata**, leaving the progress tab selected. Record counts, offer details, initial focus and any differences.

```text
698369
35061504
182004340/1
182004340/10
35061508
491588
310090
310057
17211ZE7W03
42411200623
```

2. **Ten codes.** After the five-code checks pass, paste all ten lines. Click **Cerca 10 codici**. Repeat in both modes. Check 30 distinct cells, totals, progressive offers and automatic cleanup. Confirm an eleventh distinct reference disables submission in the default build. Use fresh five-code runs for the remaining interruption tests.
3. **App refresh.** Wait for a completed cell and another in progress. Note the completed SKU and count, refresh the original app tab and verify the same selection, mode, results and remaining work. Open a second app tab at the same origin. It must not display or control the original batch. If messaging temporarily fails, return to the original tab and use **Riconnetti ricerca** when offered.
4. **App tab or window closure.** Keep a blank tab open in another window. Close the original app tab mid-run and reopen the same address. Expect no previous offers or controls, no new supplier work and the ability to start afresh. Repeat with **Finestra separata** and close the original app window instead. Check that the progress page and verified supplier tabs close and personal tabs remain.
5. **Execution window closure.** Close just the dedicated window after one result. Expect **Batch Chrome interrotto**, prior offers retained, no automatic replacement and no further dispatch. Check **Interrotte** and **Sospese** separately. If eligible, verify the displayed supplier-code list, same accounts and old tab cleanup. Check the confirmation and click **Riprendi ricerca**. Only listed cells should run in a new dedicated window.
6. **Progress page refresh.** With a supplier active, reload only the extension progress page. Expect interruption in the app and no controls on the new document. Close the unbound page manually. Repeat by closing just the progress tab. Verify prior completed results survive each time.
7. **Supplier takeover.** Select an inactive working tab during a run. Confirm just that supplier stops and the released tab stays open. Repeat by dragging a working tab into another window. Check that cancelling from the app leaves moved and personal tabs alone.
8. **Supplier tab closure.** Close only an active supplier working tab using its close control without selecting it. Check **Verifica necessaria** for that supplier, continued progress elsewhere and no automatic recreation of the closed attempt.
9. **Login expiry.** In an authorized test profile start with one supplier signed out. Confirm **Accesso richiesto** and continued progress elsewhere. Sign in manually with the original account. Once other queues settle, confirm and resume only listed untouched cells. Expand the original **Accesso richiesto** row, verify the same account, check the confirmation and click **Riprova ricerca**. Check that only this supplier and code run, that its result replaces the warning and that the other results survive a refresh. Also test a naturally expired session after a price was returned. Earlier prices should remain available and no further work for that supplier should be resumable. If the account changes, cancel, clear and start again. Never attempt to pass a challenge automatically.
10. **App cancellation.** After several cells finish click **Annulla batch** in the app. Expect zero waiting/running tasks, no new tabs, finished offers retained and verified tabs cleaned up. Wait for cleanup, refresh, confirm cancelled cells stay cancelled and try a new multi-code batch. Repeat both modes.
11. **Progress cancellation.** Start separately and add a personal blank tab in the execution window. Reselect progress. Try **Torna a Ricambi Chiari**, then return to progress and click **Annulla batch**. Verify the app totals and earlier offers. Only the personal tab should remain in that window. Close it yourself.
12. **Minimisation and sleep.** Start separately. Minimise only the execution window with the OS control. Monitor at least one completed task in the original app. Restore if still running. Record any timeouts, missing fields, unexpected focus or stale counts. Compare with the unminimised run. In a separate test sleep and wake the laptop. Check for expired or interrupted work and absence of duplicate queries. Delayed rendering alone should never cause the app to claim the user closed a window.
13. **Browser restart.** In the disposable profile quit Chrome completely mid-run, reopen Chrome and the app and confirm no session results or spontaneous searches. Check that a new batch works. Repeat by reloading the extension instead. For worker-only interruption, use `chrome://serviceworker-internals/` if available, locate the pilot ID and stop just its worker during a lookup. Return to the original app. Confirm spent operations remain interrupted and no old working tabs are claimed.
14. **Fresh batch after interruption.** Instead of resuming, enter two different authorized codes and click **Cerca 2 codici**. Expect only the new six cells, no late offers from the old attempt and no lock after cleanup. After completion select **Cancella risultati Chrome**, refresh and check that the batch stays cleared.
15. **Controlled 40-code pilot.** Default `pilotBatchLimit` is `10` in `lib/extension/config.json`. In an isolated test copy change that field to the number `40`, run `npm run build`, `npm run extension:build` and `npm run test:search:offline -- --large-only`. The last command requires the expanded setting. It exercises both modes against intercepted synthetic pages and checks that 41 distinct codes are rejected. Keep the operator build at ten until authenticated smaller runs have passed and a larger test has been authorized. For that test restart Next.js and reload the matching pilot, paste 40 approved distinct references, select the three background suppliers, check **Cerca 40 codici** and verify 120 cells, progress, refresh, cancellation and no repeated pairs. Restore the setting to ten and rebuild both artifacts before returning to routine use. Playwright remains capped at ten.

For each authenticated test record the OS, Chrome and extension versions, mode, suppliers, sanitized reference list, counts, timing of the interruption, retained results and tabs left open. Repeat on Windows with special attention to focus, minimisation, sleep, permission prompts and tab movement. Do not copy credentials, account identifiers or session data into the log.

### Recorded verification

Node 22.12.0, Next.js 16.5.3, WXT 0.21.5 and Playwright 1.64.1. Chromium ran outside the sandbox with disposable profiles, public DNS disabled and intercepted fixtures. The 40-code build used an isolated copy with no authentication files. The repository and its unpacked pilot remain configured for ten.

| Command | Evidence |
|---|---|
| `npm test` and `npm run extension:test` | 96 root tests passed, including 65 extension tests. The extension suite is a subset. Covers serialized cancellation and late completion, simulated worker/session loss, delayed creation, timeouts, missing progress document, stale owner and revision rejection, storage exceptions, write-failure marker, cleanup exceptions, no recovery through access restrictions and 120-task pacing, recovery, cancellation and storage in controlled scheduler fixtures. |
| `npm run typecheck`, `npm run extension:check`, `npm run lint`, `git diff --check` | Passed. |
| `NEXT_TELEMETRY_DISABLED=1 npm run build` | Passed. The static app and existing search, batch and auth routes built. |
| `npm run extension:build` and `npm run extension:build:production` | Both builds and manifest checks passed. Pilot ID unchanged. Production has no external origins or host, optional or required permissions. |
| `npm run extension:test:browser` and `npm run test:kramp:offline` | Passed all four controlled supplier browser suites and the five offline Kramp Playwright cases. |
| `npm run test:search:offline` | Passed the unified fixture including absence of the extension, stubbed Playwright and AI dispatch, single-code Chrome comparison, 30-cell batch, cancellation, login expiry and safe resume, revision acknowledgment, app closure, second-tab denial and the window cases. Chromium’s test-only DevTools session terminated the worker mid-search. Polling restored one interrupted and two suspended cells, with one observed supplier request and the old working tab preserved. |
| `npm run test:search:offline -- --windows-only` | Passed independently. Includes normal completion, app refresh, cancellation from both controls, execution and original window closure, progress reload, navigation and closure, an unbound copy, explicit resume of two untouched codes, supplier closure, takeover and movement, and personal tab preservation. |
| `npm run test:search:offline -- --large-only` | Passed in the isolated 40-code build, including the final rerun. Both modes completed 120 distinct tasks each, showed progressive results, restored after app refresh and issued the expected ordered requests for each supplier. The fixture also checked deduplication and 41-code rejection. |

Early runs exposed stale test expectations for failure counts and one extra tab after cancellation. The tests now distinguish interrupted, suspended and skipped cells. The implementation fences dispatch during cancellation, verifies temporary startup destinations and reports uncertain cleanup. Repeated controlled runs passed. No outstanding pre-existing failure was identified in the commands above. Exact desktop focus, account changes between successful requests, natural worker eviction, permissions revoked during real navigation, OS sleep, unexpected browser exit and Windows remain manual checks.

### Operator report and investigation, pilot 0.8.0, 2026-12-29

The operator used the first five codes in step 1 with **Finestra separata**, minimised the execution window and refreshed the original app tab. The batch continued and unrelated tabs remained open. The screenshots show these results for Tecno Garden, Errezeta Garden and Kramp.

- Before resume, Errezeta Garden and Kramp had finished all ten of their searches. Tecno Garden showed **Accesso richiesto** for `698369` after 1.6 seconds. Only `35061504`, `182004340/1`, `182004340/10` and `35061508` appeared as **Sospesa**.
- After manual sign-in, confirmation and **Riprendi ricerca**, those four searches returned two offers, one partial result, a confirmed empty result and two offers respectively. The other suppliers’ counts stayed the same. The batch ended with 14 completed and one **Da verificare**. The first row retained its original login result. It received no second check.

A one-off Chromium test with intercepted pages reproduced the 10/1/4 split, app refresh and the 14/1 outcome. The saved first attempt and all ten other supplier results were unchanged. A separate single-code search for `698369` with only Tecno Garden selected submitted that code once and left the saved batch intact.

The operator had accessed Tecno Garden earlier that day. In separate offline checks a visible username field, a temporary **Accedi** link and an HTTP 401 response each produced the same **Sessione scaduta (0)** message before any code was submitted. The recorded result lacks the signal that caused it. The live session’s expiry and any connection to minimisation or refresh remain unconfirmed.

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Single and both Chrome batch modes | Connector, 120-cell runs and recovery fixtures | Four searches completed after manual login in the separate window | Pending | Pending | Initial login signal unknown. Check price basis and background timing. |
| Errezeta Garden | Single and both Chrome batch modes | Connector, login expiry, resume and 120-cell runs | Five separate-window searches completed and retained | Pending | Pending | Verify expiry with earlier commercial offers. |
| Kramp | Single and both Chrome batch modes | Connector, worker termination, tab ownership, 120-cell runs and Playwright | Five separate-window searches completed and retained, four partial | Pending | Pending | Check partial prices and account continuity. |
| Granit Parts | Supervised foreground single only | Existing Chromium suite and batch rejection | Earlier single-code checks only | Pending | Pending | Excluded from background batches and resume. |

### Login detection and individual retry, pilot 0.8.1

The [Tecno Garden connector](../extension/suppliers/tecnogarden.ts) rechecks a visible login field or «Accedi» control for 1.5 seconds in the same owned document. The [page check](../extension/suppliers/tecnogarden-dom.ts) returns before interacting with the page while either signal is visible. An HTTP 401 ends the attempt immediately. Challenges, 403 and 429 still stop the supplier. [Validated replies](../lib/extension/tecnogarden-protocol.ts) carry only an optional, predefined login signal. The [result mapper](../lib/extension/tecnogarden-result.ts) and app show the observed reason without claiming that the session expired or that a search found zero products.

**Riprova ricerca** requires pilot 0.8.1 or later. Once all active queues settle, expand the affected code, verify the same supplier account, check the confirmation and click the button. The app sends `RETRY_LOGIN_TASK` with the original batch ID, revision, task ID and confirmation. Chrome checks the user gesture. The worker verifies the original owner, 30-minute limit and stored login outcome. It derives the supplier, reference and mode from the saved batch. Only that cell gets a new attempt with a distinct reply ID. No new permission or storage area is used.

**Riprendi ricerca** remains limited to untouched cells. A retry can run before or after resume. If the supplier returned offers before a subsequent login prompt, or encountered a restriction or lost tab ownership, start a separate search for missing codes. Cancelled batches cannot retry. A new login prompt requires another manual decision. Reloading the extension clears the previous session, so retain any needed results before installing 0.8.1.

The five-code offline Chromium fixture reproduced the original login interruption and resumed the four untouched Tecno Garden searches. After the individual retry for `698369`, 15 searches were complete and the other 14 saved results were identical. The test included two app refreshes and a narrow viewport. The current-window fixture also retried just one Errezeta Garden code. Connector fixtures checked delayed session rendering, persistent controls, HTTP 401 and challenges. The new automated tests cover exact requests, owner, revision, permissions, account boundaries, cancellation, pacing, worker loss, expiry and reply correlation.

Verification for 0.8.1 passed all 100 root tests, including the 69 extension tests. TypeScript, lint, the Next.js build, both extension builds and manifest checks passed. All four supplier browser suites, the unified search suite, the separate-window suite and the offline Kramp Playwright suite passed. The 40-code browser measurements above are from 0.8.0. The automated checks used no live supplier accounts.

**Manual retest passed · 2026-12-29.** The operator confirmed that the Tecno Garden login recovery and individual retry update worked in pilot 0.8.1.

**Phase 8 stops here.** A clean five-code comparison in both modes, the ten-code checks and Windows validation remain open. Phase 9 benchmarking has not started.

## Phase 8B — Single-code searches and session checks, 2026-12-29

**Pilot 0.8.3 · protocol 1.** The operator confirmed one four-supplier run in a separate window with 0.8.2. The operator’s 0.8.3 screenshot confirms **Connesso** for all four suppliers, including Tecno Garden. The remaining desktop cases await manual verification. Phase 9 has not started.

### Behaviour

- One distinct reference uses the same scheduler, per-supplier progress, ownership, cancellation and refresh recovery as multiple references. The app displays each reply immediately and shows the overall offer count when all suppliers have replied. The current window remains the default. Starting another Chrome search replaces the previous saved search, including when the new search has only one reference.
- The worker accepts `START_SINGLE` for exactly one reference and `START_BATCH` for two or more. Duplicate input lines collapse before dispatch. Up to four suppliers can run in parallel. Granit remains excluded from multiple references. Earlier extension versions keep their previous single-code path.
- Selecting Chrome with already selected and enabled suppliers, selecting an enabled supplier, or pressing **Ricontrolla** can open temporary background tabs in the app window. The checks use each portal’s fixed home page. No product search, login submission or cookie access is involved. Initial app load, refresh and elapsed time initiate no supplier checks. After granting a new site, use **Verifica**.
- A `CHECK_SESSION` request identifies one supplier. The reply returns a status with the validated supplier, request and version. A fresh positive check is reused for up to two minutes in the current page. Connected suppliers show the status and time without **Ricontrolla**. Each search checks access again. The reminder to recheck after signing in appears only when a selected supplier reports **Non connesso**. Explicit login or restriction signals can supersede an earlier successful check. An inconclusive page remains unverified. A restriction blocks a new search with that supplier selected. Stop and inspect the portal manually.
- A single-code Granit search selects its own tab in the chosen window. Other supplier tabs stay in the background. Normal cleanup returns to the opener and removes owned tabs. If all expected prices are missing, the Granit result tab can remain open for inspection. Changing the selected tab in that window during the lookup releases Granit. A selected tab in an unfocused or minimised window may display different commercial data. Multiple references with Granit remain disabled pending desktop evidence.
- Signing in or verifying a session does not repeat a search. After the run settles, **Riprova ricerca** can replace an eligible login result for one supplier and code. **Riprendi ricerca** still runs only work that never started. Both require the original app tab and account confirmation within 30 minutes from the original start. Clear the saved search before switching accounts.

### Four-supplier desktop report and app changes, 2026-12-29

The operator completed a **Finestra separata** search for `698369` using Chrome pilot 0.8.2. All four searches finished. The screenshots show 17 offers across Tecno Garden (3), Errezeta Garden (2), Kramp (3, partial) and Granit (9). The Kramp result explains the partial overall label. This confirms completion for this run. Commercial accuracy, window focus and minimised Granit behaviour still require separate checks.

The operator confirmed that Granit worked in the separate window. This run exercised one selected Granit tab alongside three background suppliers. The next check for batch support is whether successive Granit lookups keep the correct reference, prices and availability as each new tab becomes active. The earlier minimised five-code run covered only Tecno Garden, Errezeta Garden and Kramp.

The original UI discarded badges after two minutes and showed **Accedi** for every missing or inconclusive check. The app now keeps the last observation with its time and source. **Connesso** requires a confirmed check or evidence from a search. Errezeta Garden, Kramp and Granit check signed-in state during search. Tecno Garden can return a public catalogue, so only a parsed customer price establishes a fresh positive from its results. A timeout alone does not change the last login state. Only **Non connesso** shows **Accedi**. **Esito incerto** and **Accesso bloccato** provide **Apri sito**. Restoring a run uses its observed results and original timestamps. Manual checks apply to the current page and never retry a search.

Single-code searches offer supplier filters with counts and a **Tutti** option. Multiple codes keep their individual summaries. Chrome offers start collapsed with the article, match, availability and customer or net price visible. Expand a row to inspect the full commercial terms and product link. Diagnostics remain visible on failures and available under **Dettagli tecnici** on offers. These app changes work with 0.8.2. The subsequent Tecno Garden fix requires reloading the extension.

### Tecno Garden session check in 0.8.3

The operator saw **Esito incerto** in 0.8.2 while the portal showed **LOGOUT** moments later. The previous check required an exact label inside an anchor or button. An offline form with a visible submit input reproduced the missed login. The screenshots do not establish the portal’s exact markup or when the header appeared.

The session check now accepts visible logout labels on form buttons, custom controls and the account header. A Tecno Garden page with inconclusive evidence gets 3.5 seconds to render the account controls within the existing 12-second limit. Login forms and access restrictions take priority. The extension sends only the session outcome and never clicks the logout control.

The focused offline Chromium suite passed with submit buttons, nested labels, accessible names, a plain toolbar and a delayed logout control. Hidden controls and explanatory text stayed inconclusive. The separate Tecno Garden lookup suite, both manifest checks, lint, type checks and 103 tests also passed.

### Local restart confirmed, 2026-12-29

The previous Next.js test server still held `.next/dev/lock` after it stopped listening on port 3000. Stopping it with `Ctrl+C` in the original terminal released the lock. The operator confirmed that `npm run dev` then worked. Stop test servers started for a check before handing the app back to the operator.

### Manual acceptance checklist

Record the Chrome and OS versions, mode, supplier names, code, status, count and any missing fields. Keep account identifiers and credentials out of the notes. Stop on any challenge or restriction.

1. Save any needed results first. Reloading the extension clears stored runs. Reload the unpacked pilot in `chrome://extensions/` and refresh the original app tab at `http://127.0.0.1:3000/`. Confirm **Estensione connessa**, **Versione 0.8.3** and **Protocollo 1**. If Tecno Garden already shows **LOGOUT**, select it in the app. Expect **Connesso** without a product query or another login.
2. Select **Chrome Extension** with Tecno Garden, Errezeta Garden and Kramp. Grant missing permissions with **Abilita**. Check the outcome and time for each portal. Only **Non connesso** should show **Accedi**. Check that the temporary tabs close without submitting any code. Deselect and reselect a recently verified supplier. A fresh positive result should be reused. Wait two minutes and confirm the last observation remains visible. With all suppliers connected, check that **Ricontrolla** and the reminder are absent.
3. Enter only `698369`, select **Finestra separata** and press **Cerca offerte**. Expect three independent tasks. Switch between a supplier and **Tutti**, then expand an offer and check the commercial terms. Refresh the original app tab while they run. Leave the progress page and supplier tabs untouched. Confirm three final outcomes, no duplicates, and cleanup of the work tabs. Check the same search in **Finestra attuale**.
4. To reproduce the login case, use a test account or a naturally expired session with Tecno Garden signed out. Start the same single-code search. Let the other two suppliers finish. Record their results and retrieval times. Sign in through **Apri Tecno Garden** with the same account. **Ricontrolla** should update only the badge. Check the account confirmation in the result and press **Riprova ricerca**. Only Tecno Garden should run. Verify its new result, unchanged results and timestamps for the other two, and persistence after an app refresh.
5. Start another single-code search and press **Annulla ricerca** while a supplier is running. Check that completed results remain, outstanding tasks stop and unrelated tabs stay open. Start a new search and check that it replaces the previous results.
6. Run `698369` with Granit alone in **Finestra attuale**, then in **Finestra separata**. Keep the Granit tab selected. Compare references, gross and net prices, VAT, units and availability with the visible portal, particularly articles `33270302` and `715698369` if offered. Repeat with all four suppliers, first with the separate window visible, then while working in the original window. Optionally compare a minimised run as a separate experiment. Record missing prices or a remaining Granit tab. A complete commercial comparison is required before extending Granit to more codes.
7. With Granit selected, add a second distinct code and verify that submission is blocked. Deselect Granit and run the five codes below in **Finestra separata**. Check 15 task outcomes, progress across an app refresh and retention of unrelated tabs.

```text
698369
35061504
182004340/1
182004340/10
35061508
```

### Offline verification

The pilot and production builds retain their previous permissions. Type checks, lint, both extension builds with manifest verification, the Next.js build and 103 tests (including 72 extension tests) passed. The focused browser test is `npm run test:search:offline -- --single-only` after both app and pilot builds. Intercepted portal pages cover session evidence, short-lived login controls, a restriction, reuse of recent positive checks, explicit verification, a single foreground Granit task alongside three other suppliers, app refresh, cancellation and login retry without replacing other replies. The app checks also cover repeated inconclusive checks, the login link, restoration of all four badges, advancing the clock by 125 seconds without supplier visits, filtering, keyboard expansion and a 390 px viewport. These fixtures use no live accounts. Desktop focus, actual account sessions, supplier data and Windows behaviour require manual verification.

The full unified search suite, the four offline supplier browser suites and the offline Kramp Playwright suite passed. A repeat Kramp run exposed a race in the fixture when a navigation arrived before Playwright created the frame. The Kramp and Errezeta fixtures now observe tab creation independently, assert a single new tab for each authorized search and check that existing pages never navigate to the supplier. Both affected suites passed again.

## Granit batch pilot 0.8.4

**2026-12-29 · Protocol 1 · Two codes passed on desktop. Five codes completed after resume.** Following the successful single-code comparison, the operator approved an experimental extension of the Phase 8B workflow. This supersedes the earlier single-code limit for Granit in **Finestra separata**. The current window still supports a single Granit code. The other suppliers work in both modes.

### Behaviour and limits

- The app, extension and saved search validation require the separate window for two to ten distinct codes with Granit, including Granit alone. This limit still applies if the other suppliers use the optional 40-code configuration. The pilot adds no permissions.
- Up to four suppliers run independently. Granit opens one selected tab per code and waits two seconds between lookups. The other three suppliers use background tabs. Chrome returns to the progress tab between Granit codes. The operator reported that the separate window came to the front repeatedly during the batch.
- Before starting another Granit code, Chrome checks whether the work window is minimised or another tab has replaced the progress tab as the selected tab. In either case it suspends unstarted Granit searches. If all expected prices are missing, the extension retains the partial result and leaves the tab open for inspection. It also suspends further Granit work if it cannot confirm tab cleanup. These pauses allow the other suppliers to finish.
- Switching away from an active Granit tab in the work window, closing that tab or encountering a restriction stops that supplier. Review those codes manually. The existing login, retry and account continuity rules still apply. **Riprendi ricerca** only starts suspended work in a new window.

### Desktop results, 2026-12-29

The operator reported a successful two-code test. The 16:07 screenshot shows **Ricerca completata** for Granit on `698369`, with net prices and availability visible. A comparison of all fields against the portal remains open.

The five-code **Finestra separata** run used all four suppliers. At 16:09, all 15 searches for Tecno Garden, Errezeta Garden and Kramp had finished. Granit returned nine offers for the first code. The other four Granit searches showed **Sospesa** and had never started. After **Riprendi ricerca**, the 16:10 screenshot showed 20 of 20 completed, zero errors, zero cancellations and zero requiring intervention. The earlier offer counts stayed the same.

| Code | Granit before resume | Granit after resume |
|---|---|---|
| `698369` | 9 offers, partial | 9 offers, partial |
| `35061504` | Suspended | 2 offers, partial |
| `182004340/1` | Suspended | 7 offers, partial |
| `182004340/10` | Suspended | No matches |
| `35061508` | Suspended | 2 offers, partial |

The reminder to close leftover tabs appeared before and after resume. It indicates that the extension could not confirm cleanup somewhere in the batch. One possible cause is a Granit tab retained for inspection when all expected prices were missing. The extension also pauses Granit if it cannot confirm that the window and progress tab are ready for the next code. A partial result alone does not trigger a pause. The screenshots do not identify the exact trigger, and the pricing detail at 16:07 belongs to the earlier test.

**Open issues.** Record the precise suspension reason in a future run and investigate the repeated switches to the work window. An uninterrupted five-code run and a ten-code desktop run remain unverified.

### Desktop check

1. Save any needed results before reloading the unpacked pilot in `chrome://extensions/`. Refresh the app at `http://127.0.0.1:3000` and check for **Versione 0.8.4**. Select **Chrome Extension** and all four suppliers. Verify access. Stop if a portal shows a challenge or restriction.
2. Paste the first two codes below. **Finestra attuale** should explain why submission is disabled. Choose **Finestra separata** and press **Cerca 2 codici**. Leave the work window visible and let Chrome manage its tabs. Expect eight tasks. Confirm that Granit selects a fresh tab for each code. After the run, compare the references, gross and net prices, VAT, sales units and availability with the portal. For `35061504`, verify the alternative reference if Granit suggests one.
3. If the two-code comparison passes, repeat with the first five codes, then all ten. Expect 20 and 40 tasks respectively. Refresh the original app tab during the five-code run and check for missing or duplicate results. Confirm that any personal tabs remain open after completion.
4. On a fresh batch, cancel from the app after Granit has returned one result. Check that the completed result stays available, the unstarted codes remain cancelled and the extension closes its own working tabs. If a separate test leaves Granit codes suspended, inspect any retained tab and close it before confirming the same account and pressing **Riprendi ricerca**.

```text
698369
35061504
182004340/1
182004340/10
35061508
491588
310090
310057
17211ZE7W03
42411200623
```

### Offline verification

The app and extension type checks, lint, Next.js build and both extension builds with manifest verification passed. All 109 tests passed, including 78 extension tests. The scheduler checks cover login retry, worker restart, restriction handling, tab loss, independent pacing and rejection of older versions or current-window Granit batches.

The full offline search suite and the Granit browser suite passed. Chromium completed 8, 20 and 40 distinct tasks across four suppliers using intercepted pages in a temporary profile. Each Granit code used a fresh selected tab in the same work window. References, gross and net prices and availability matched the fixtures. The five-code run survived an app refresh. Separate cases verified cancellation, preservation of a personal tab selected between codes, and resuming after inspecting a result with missing prices.

After building the app and unpacked pilot, run `npm run test:search:offline -- --granit-batch-only` for the focused Chromium checks. Confirm focus changes, minimisation, account prices, stock and Windows behaviour separately on desktop.

## Kramp promotional net prices in pilot 0.8.5

**2026-12-29 · Protocol 1 · Both live Chrome searches passed.** For article `698369` the operator initially saw **Non disponibile** in the app. Opening **Netto** on Kramp showed a crossed-out €4.12, a current €3.45 and a 16% saving. **Lordo** was €6.34. These amounts describe the reported case only. The previous reader discarded the whole net field whenever it contained a crossed-out amount.

Chrome and Playwright now share the reader for the results grid and product pricing. They expand **Netto** once per control and wait for an amount. The reader excludes a crossed-out price and recognises the savings caption. Ambiguous amounts and quantity tiers remain unpriced. If the grid has no usable net price, the reader checks the already open product page for the same article code, excluding suggested products. A confirmed promotional price carries a **Promo** badge in the summary and details. Gross price, stock, VAT and price basis remain independent.

All 111 project tests, both type checks, lint, the app build and both extension builds passed. Offline Chromium checks passed for 18 extension scenarios and 7 Playwright scenarios. They covered delayed prices, promotions on the card and the detail page, crossed-out prices without a replacement and access restrictions. The single-code app test verified **Promo** in both views and kept the old amount out of the result.

### Kramp desktop results, 2026-12-29

The operator ran two single-code Chrome searches with Kramp alone in **Finestra separata**. The screenshots at 16:33:24 and 16:33:58 show **Ricerca completata** for both searches, with zero errors, cancellations or tasks requiring intervention. All five offers displayed a net price and stock availability.

| Search code | Kramp article | Net price shown | Promo badge |
|---|---|---:|---|
| `698369` | `698369` | €3.45 | Yes |
| `698369` | `992352` | €7.33 | No |
| `698369` | `4216WM` | €17.54 | Yes |
| `35061504` | `FGP013467` | €7.50 | Yes |
| `35061504` | `1350615040LC` | €17.44 | No |

The three prices missing on 28 December now appear with **Promo**. The €3.45 for `698369` matches the earlier Kramp product screenshot. Both offers for `35061504` still show **Corrispondenza da verificare** for product fit.

### Playwright desktop batch, 2026-12-29

The operator completed **5 of 5 codes** with Tecno Garden, Errezeta Garden and Kramp selected. All three sessions showed active access. Granit was disabled because it requires Chrome Extension. The 16:39:05 screenshot shows **32 offers** across the five codes. Each code was marked **Risultato parziale**, so some data still needed review.

| Search code | Offers across suppliers |
|---|---:|
| `698369` | 8 |
| `35061504` | 5 |
| `182004340/1` | 9 |
| `182004340/10` | 3 |
| `35061508` | 7 |

For `698369`, the 16:38:51 screenshot shows Kramp completed its search in 12.6 seconds with three confirmed results. The exact match was in stock at €6.34 gross and **€3.45 net** with the **Promo** badge. The net price matched both Chrome and the expanded Kramp product page. The screenshots do not establish price agreement for the other articles. This run preceded the Playwright layout change.

### Shared supplier status and results

Playwright and Chrome Extension now use the same [supplier badges](../app/supplier-session.tsx) and [results layout](../app/search-results.tsx). The local Playwright and AI methods share their login controls on the supplier cards. A connected supplier shows the last check or search time without a recheck button. Chrome permissions and browser sessions remain separate.

With one code, use the supplier filters. With multiple codes, expand any number of rows to compare results. Open a product to see its price details or **Dettagli tecnici** to inspect supplier timings. The Playwright batch above represents 15 supplier searches. Playwright publishes all three results together when each code finishes. Chrome updates each supplier independently. Cancelling a Playwright batch keeps the finished codes, and **Cancella risultati Playwright** clears the page.

Run `npm run build` followed by `npm run test:search:offline -- --playwright-only` to check the local UI against simulated API responses. The five-code fixture uses the same inputs as the desktop run and synthetic offers.

### Granit delayed prices in the separate window, pilot 0.8.6

On 2026-12-29 at 17:00 the operator's five-code Chrome run showed 20 of 20 supplier searches completed. For `698369`, Granit returned nine offers with **Risultato parziale**. The visible offers had article codes and titles but lacked net prices and stock. The expanded `33270302` also lacked gross price, VAT and sales unit. The operator confirmed prices were visible in the Granit tab. The screenshots do not establish when the portal populated the fields or whether the other four codes had the same problem.

An offline Chromium test reproduced the failure in 0.8.5. The extension could accept unchanged results after 2.5 seconds, before the test page displayed prices at 4.5 seconds. In 0.8.6, a selected Granit tab gets up to 12 seconds from the first recognised results for each expected net price and stock status to appear. Complete results still finish promptly. **Da richiedere** and **non più fornibile** are valid without a price. The extension checks the final diagnostic read for new data and continues to enforce the same session, query and access checks. It does not repeat the search.

The progress panel counts partial searches within the completed total. An amber supplier badge identifies a partial result. The Granit message counts offers missing an expected net price. If all prices are absent for products expected to have prices, the extension retains the tab for inspection. **Riprendi ricerca** still starts only suspended codes.

All 112 project tests, type checks, lint, the app build and both extension builds passed. The Granit browser suite passed the delayed-price case and stopped on a restriction appearing during the wait. Offline Chrome batches completed 8, 20 and 40 supplier searches. In the five-code test, one article showed its gross price immediately, its net price after four seconds and stock after eight seconds. The summary and expanded offer kept the correct values after an app refresh, distinct from the adjacent product. Checks for absent prices, resume, cancellation, personal tabs, single-code Chrome searches and the Playwright UI also passed.

**Desktop retest passed on 2026-12-29.** The operator confirmed that Granit prices appeared again in the live Chrome **Finestra separata** batch after the 0.8.6 fix. This resolves the reported missing prices for the retested batch.

If the issue recurs, compare the prices and stock for `33270302` and `715698369` in the retained Granit tab with the app results for `698369`. Check the extension's **[Granit] Dati commerciali** diagnostic for visibility and label markers.

## Step 10 — Viasanti private pilot 0.9.0, 2026-12-30

**Implementation verified offline. Customer release pending.** Follow the [deployment and rollback guide](viasanti-pilot-deployment.md) and [Italian employee guide](viasanti-guida-rapida.md). The 0.8.6 desktop confirmation above predates this release. No new live searches, GitHub push, Vercel deployment or customer installation took place.

### Decisions and review

- One Next.js project at the repository root. WXT remains a separate local build in the same repository. The root TypeScript, lint and build paths work without generated Next types, WXT, extension dependencies or output. The layout now types its children directly. A standard import suffices without Services or extra Vercel config.
- The explicit pilot build forces Chrome in the initial render, hydrated UI and restored searches. A new profile starts with no suppliers selected and **Finestra separata** selected. The ten-code limit, four supplier adapters, foreground behaviour, permission prompts, account checks and recovery constraints remain in place. Local development retains all three methods.
- Reviewed all three App Router endpoints. No server actions were found. Local handlers moved unchanged to adjacent modules. Each operation runs behind a build-time gate and a Vercel runtime check. The original loopback and same-origin checks still apply locally. An initial helper-only gate left Playwright in the route traces. Placing the literal build condition alongside lazy imports removed both Playwright and OpenAI from all three pilot traces.
- The hosted worker and manifest use the same validated HTTPS origin. The local and restrictive targets remain separate. The key, extension ID, protocol 1 and supplier permissions are unchanged. Sender validation also rejects credential-bearing and non-HTTP(S) URLs. The app and extension have independent release versions of 0.9.0.
- The pilot uses direct supplier images with referrer suppression and no hosted image optimisation. Product codes stay out of app form URLs. No local API polling in pilot mode. Session storage and expiry are unchanged. The diagnostics action formats an allowlist locally and counts partial outcomes separately. No automatic reporting.
- Reviewed the current tracked tree for local profiles, session files, private environment files, credentials, generated builds, traces and archives. No such tracked artefacts surfaced. The environment example is intentional. This review covered the current checkout, without a historical Git audit.

### Automated verification

| Check | Result |
| --- | --- |
| Clean root install | The initial npm 10 install rejected missing optional peer entries. Regenerated the root lock and refreshed compatible transitive dependencies. npm 10.9 lock verification and a clean npm 11.6.2 install passed. The root audit reported zero findings on the final install. |
| Root typecheck, lint, unit tests | Passed in isolation before Next type generation. 117 tests passed with no skips. |
| Local and hosted builds | Both passed. Also tested a clean root-only build with `VERCEL=1 VERCEL_ENV=production NEXT_PUBLIC_APP_MODE=pilot` and an empty browser path. No supplier profiles, credentials, OpenAI key, WXT output or nested install required. |
| Configuration failures | Missing Vercel mode, an invalid hosted mode, and invalid or missing extension origins were rejected as intended. |
| Pilot server | All ten GET/HEAD, POST, PUT and DELETE combinations listed in the guide returned empty 404s over loopback. Hosted route traces passed the dependency check. |
| Extension | Typecheck, localhost, restrictive production and hosted builds passed. A separate clean extension-only install, check and package passed. The verified six-file ZIP had a root manifest. Test origin `https://viasanti-fixture.example` is for offline use only. The retained test ZIP is prefixed `TEST-ONLY-` to avoid accidental distribution. |
| Chromium hosted fixture | The extracted ZIP completed the actual handshake on the intercepted HTTPS origin. Both local origins, a lookalike, subdomain and different port were refused. Fresh profile, old version, simulated disconnect/reload, permission gating, ten-code limit, Granit window mode, no unexpected app requests, clipboard copy and manual fallback passed. |
| Offline regression | All four supplier browser suites, Playwright Kramp and all 41 checks in unified search passed. Coverage includes single and multi-code results, mixed status, delayed and missing prices, login checks and targeted retry, cancellation, progress after refresh, worker loss, ownership and recovery. |
| Extension dependency audit | npm reported four high findings on one development chain through WXT, linkedom, htmlparser2 and domutils. No npm fix was available. Review upstream before packaging, use trusted inputs only and retest after any upgrade. No forced override was applied. |

The build machine used Node 22.12.0. An ESLint dependency warned it needs at least 22.13 on the Node 22 line. Use a current 22.x patch. ESLint 9 also printed a support warning. Actual Vercel protection and routing, live portal accuracy, Windows/macOS installation and customer Chrome policies still need the documented manual checks.

### Files changed or created

| Area | Files |
| --- | --- |
| Build and shared configuration | `.gitignore`, `package.json`, `package-lock.json`, `next.config.ts`, `lib/app-mode.ts` |
| API guards and preserved local handlers | `app/api/local-only.ts`, `app/api/auth-sessions/route.ts`, `app/api/auth-sessions/local.ts`, `app/api/batch-search/route.ts`, `app/api/batch-search/local.ts`, `app/api/search/route.ts`, `app/api/search/local.ts` |
| App interface | `app/layout.tsx`, `app/page.tsx`, `app/page.module.css`, `app/search-client.tsx`, `app/chrome-batch.tsx`, `app/extension-connection-indicator.tsx`, `app/pilot-diagnostics.tsx` |
| Messaging and diagnostics | `lib/extension/client.ts`, `lib/extension/config.ts`, `lib/extension/protocol.ts`, `lib/extension/diagnostics.ts` |
| Extension | `extension/package.json`, `extension/package-lock.json`, `extension/wxt.config.ts`, `extension/entrypoints/background.ts`, `extension/scripts/origins.mjs`, `extension/scripts/origins.d.mts`, `extension/scripts/verify-build.mjs`, `extension/scripts/package-pilot.mjs` |
| Tests | `tests/pilot.test.ts`, `scripts/test-pilot.mjs`, `scripts/check-pilot-routes.mjs` |
| Documentation | `README.md`, `docs/chrome-extension-progress.md`, `docs/viasanti-pilot-deployment.md`, `docs/viasanti-guida-rapida.md` |

## Tecno Garden first search in the hosted pilot · extension 0.9.1, 2026-12-30

The operator's first hosted comparison of `698369` used app and extension 0.9.0, protocol 1 and **Finestra separata** on macOS. The screenshot and copied report confirm the extension connected. Errezeta Garden returned two offers, Kramp three and Granit nine. Tecno Garden returned `TECNOGARDEN_LETTURA` after 16.3 seconds. The zero candidate count means the extension could not verify the search. It does not confirm zero matches. The report alone cannot identify the failed stage.

In two synthetic Chromium fixtures 0.9.0 returned the same error. A form visible before the page installed its filter handler failed after 16.7 seconds. A welcome dialog that replaced the form on close failed after 15.6 seconds. These are possible explanations for the live failure.

Extension 0.9.1 waits for the home page to finish loading. When a recognised welcome dialog is present, the connector dismisses it once and checks access and controls again on the same document. It submits one search and still requires a matching filter request and fresh results. No permissions, server changes or protocol changes are needed. A local worker console message identifies a failed stage using only a fixed label (`home`, `form`, `filter_missing`, `filter_pending` or `catalogue`).

Root and extension type checks, lint, 117 tests and the single-code comparison suite passed. Both local and hosted Tecno Garden fixtures passed, including slow loading, form replacement, login revealed after dismissal and stale results. A separate offline pilot build passed the connection checks using the packaged 0.9.1 ZIP. The operator still needs to retest the affected code in the original pilot profile with 0.9.1 and compare offers on the portal. No live supplier query was run during development.

## Tecno Garden catalogue without a confirmed filter · extension 0.9.2, 2026-12-30

The operator retried `698369` with 0.9.1. Tecno Garden failed alone and alongside Errezeta Garden, including after a positive session check. The worker reported `filter_missing`. On inspecting the working tab the operator saw the expected products at the bare catalogue path, without the code in the address, search field or heading. This identifies the missing confirmation. The reason Chrome did not confirm the filter remains unknown. A matching synthetic catalogue without an observable filter reproduced the failure on 0.9.1 in 15.3 seconds.

Extension 0.9.2 keeps the confirmed filter route. If there is no verified filter, the extension can inspect details only after submitting the code once and observing a supplier-initiated, uncached HTTP 200 GET for the bare catalogue in the owned tab. It requires a new loaded document and a changed, stable, nonempty grid. A conflicting request or visible code prevents recovery. Each retained item must independently confirm the exact supplier code or original reference. The connector checks before requesting availability and again on the final snapshot. A subset stays partial and an unverified empty result remains a reading error.

The local worker can now report `filter_conflict` for conflicting request evidence, `catalogue_unverified` for an inconclusive catalogue, or `reference_unverified` if no inspected product confirms the reference. Only fixed labels are logged. The hosted app remains at 0.9.0 with protocol 1 and unchanged permissions.

Root and extension type checks, lint, 118 tests, both extension builds and the single-code comparison suite passed. The Tecno Garden browser suite passed in both configurations with external DNS disabled. Synthetic checks covered mixed and unrelated references, conflicting queries, unchanged documents and empty catalogues. Additional probes confirmed recovery with an unavailable XHR body and rejection of an HTTP 500 catalogue. The unchanged ZIP passed the isolated pilot connection checks. A temporary copy with pregranted site access displayed two synthetic products and the customer price for `698369` in **Finestra separata** and restored them after refresh without resubmitting.

Live verification remains open. Reload the hosted extension in place, confirm version 0.9.2 and run `698369` with Tecno Garden alone in **Finestra separata**. Leave the working tab in the background. Compare the returned articles and prices with the portal before testing all suppliers. No live supplier searches or deployment were performed during development.

## Tecno Garden catalogue navigation · extension 0.9.3, 2026-12-30

The operator reported `filter_missing` again with 0.9.2 and app 0.9.0. The comparison failed after 16.6 seconds with no candidates. The supplier screenshot showed three product cards. The worker had neither a verified filter nor a qualifying catalogue GET. The exact request method and event delivery in that Chrome profile remain unknown.

In an offline Chromium reproduction, a form submitting directly to the bare catalogue by POST showed the expected cards and produced `filter_missing` in 0.9.2 after 15.4 seconds. The 0.9.3 extension recognises a supplier-initiated, uncached HTTP 200 catalogue POST as well as a GET. When the worker lacks a usable completion event, it checks the new document's navigation timing, status, transferred bytes, exact destination and home-page referrer. A failed or cached response seen by the worker still blocks this path. The stable grid and exact article or original-reference checks remain mandatory before an offer can be returned. No second submission is made.

The isolated Beta app displayed all three synthetic offers in **Finestra separata** with pregranted access. A repeat with the completion listener disabled in a temporary test copy also passed. Refreshing restored the three offers without resubmitting. The unchanged ZIP passed the pilot connection and origin checks. No change to the deployed app, protocol or permission set is required.

The operator should confirm extension 0.9.3 and compare `698369` with Tecno Garden alone, leaving the working tab in the background. If the run still fails, record only the worker stage. It now distinguishes a missing navigation record, rejected response, unreadable catalogue, missing links and unverified product references. No console input, page contents or account details are needed.

## Tecno Garden packs and catalogue submissions · extension 0.9.4, 2026-12-30

The operator's 0.9.3 run of `698369` took 8 seconds and returned `310300` and `698369`. In the subsequent five-code, four-supplier batch, 14 searches completed fully, 4 partially and 2 with extraction errors. Tecno Garden was partial for `698369` and `35061508`, and failed for `182004340/1` and `182004340/10`. Granit was partial for `35061504` and `35061508`. The app also requested a check for leftover tabs. The screenshots do not identify which tab triggered that warning.

The [six-pack detail](https://www.tecnogarden.com/catalogo-articoli/prodotti/filtri-aria/confezione-6-filtri-698369) gives `4216` for both the article and the original code. The title identifies the contents as `698369`. The previous fixture incorrectly put the searched code in the original-code field. With the supplier's fields, 0.9.3 reproduced the two-offer result. After a fresh catalogue load, 0.9.4 also accepts a filter pack whose complete title ends in the exact requested code after the quantity and product type, provided the original codes are absent or repeat the SKU. The app preserves the original references, marks the fit uncertain and leaves the price basis unknown.

The operator's manual search for `182004340/1` showed one [blade, SKU 400410](https://www.tecnogarden.com/catalogo-articoli/prodotti/lame/lama-520-al-or-82004340), with original reference `82004340`. The deliberately incorrect `182004340/10` showed 2,202 results. The full-screen search screenshots do not establish which request the extension received. The connector checks a direct catalogue POST for a single matching search field, ties it to a successful uncached response by request ID and requires a changed, stable catalogue. That evidence permits a lone suggestion with uncertain fit or an explicit empty message. Conflicting fields prevent recovery. A broad suggestion list, an empty grid or a similar part number cannot establish absence or compatibility.

The isolated Beta app completed 20 simulated searches in a separate window using the five reported codes and four suppliers. It showed the pack and blade as uncertain, kept the two suffixes distinct and closed the work tabs. The empty-result test used an explicit supplier message. The unchanged ZIP passed the pilot connection and permission checks. These are offline checks. The signed-in catalogue behaviour for the two slash codes still needs confirmation. No hosted app, permissions or protocol changes are required.

## Match evidence and paused searches · app 0.9.1, 2026-12-30

The operator's five-code run showed four paused Granit searches after 16 of 20 searches had finished. After resume, 13 searches completed fully, 5 partially and 2 failed. Tecno Garden returned three offers for `698369`. Both `182004340/1` and `182004340/10` still had an unverified outcome. The screenshots do not identify the failing verification step or show the references behind the other suppliers' offers.

The app now counts exact article codes, supplier-declared compatibility and suggestions separately. A title alone at Errezeta and alternative codes alone at Kramp are suggestions. Granit substitutions retain their uncertain status. Unverified Tecno Garden results prompt a manual check and retain the extraction diagnostic. A stale search ID clears silently on initial load. A lost connection during a search still prompts reconnection. While other suppliers continue, paused tasks tell the operator to wait. The resume panel then lists the unstarted searches and the deadline.

Local and pilot builds, type checks, lint, 122 tests and offline browser checks passed. The pilot checks use synthetic references and the existing 0.9.4 ZIP. Publish the web app on the same protected origin to make these changes available. The supplier searches were not run against live accounts.

## Purchasing comparison · app 0.10.0, 2026-12-31

The [comparison view](results-comparison.md) derives representative offers, availability and groups in the web app. Exact articles and supplier-declared alternatives have separate prices. Suggestions appear as counts in the matrix. Missing customer prices, unknown stock, supplier errors and partial results remain distinct. The original nine Granit offers were unavailable for inspection. Synthetic replies verified that the interface preserves received net prices, including after a refresh.

Both Next.js builds, lint, type checking, the unit suite, offline Kramp and unified browser searches, pilot route restrictions and offline pilot checks passed. The pilot rehearsals used the existing 0.9.4 and 0.9.5 ZIPs separately, with intercepted requests and synthetic supplier data. Eleven screenshots cover widths from 390 to 1920 pixels. Neither live accounts nor the production deployment were tested.

Deploy only the web update on the same protected pilot origin. Keep protocol 1 and the installed extension. Refresh after completing active searches. Changes to Granit capture or timing and Tecno Garden verification remain separate work.
