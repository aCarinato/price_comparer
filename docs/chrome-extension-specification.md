# Ricambi Chiari — Chrome extension specification

**Repository** `aCarinato/price_comparer` · **Location** `docs/chrome-extension-specification.md` · **Scope** Local technical pilot

## 1. How Codex should use this document

This document describes the destination. The current user prompt selects the work for this session.

- **Implement only the explicitly requested phase. Stop at its boundary.** If the user only asks for a review, provide a review. If asked to begin the project without a phase number, start with Phase 0 only.
- Read applicable `AGENTS.md` files, `README.md`, this specification and `docs/chrome-extension-progress.md` if present. Inspect the working tree and relevant source before editing. Follow repository instructions, including any requirement to consult the installed Next.js documentation.
- Treat the current repository as authoritative for existing behaviour. Flag material conflicts with this specification. Preserve unrelated work and keep changes small enough to review.
- Use later phases for context. Avoid implementing their features, installing speculative dependencies or restructuring the project in advance.
- Work on the current branch. Do not create branches, commit, push, publish, deploy or change external services unless explicitly requested.
- Complete and test all feasible work within the requested phase. If interactive login is needed, leave that step to the operator. Record the exact missing verification and continue independent work within the same phase.
- At the end of each phase, update the progress file, report results and stop. A suggestion for the next phase does not authorise starting it.

Keep this specification stable. Record implementation decisions and deviations in the progress file. Change the specification only when requested.

## 2. Product and decision to make

Italian gardening equipment dealers such as Viasanti Lino SNC search several authenticated supplier portals for the same spare part. They need comparable purchase prices, availability and a direct link to each offer. An employee reviews the results and completes any order on the supplier's own website.

Evaluate Chrome as an additional execution method alongside deterministic Playwright and the existing experimental AI agents. Use the same Italian interface and offer semantics so differences in speed, accuracy and usability can be attributed to the execution method.

The pilot should run on the developer's Mac and on a dealer's Windows computer. The extension should use the dealer's regular Chrome session where supported. It must work without store publication, a VPS, a native agent, a paid browser service, supplier APIs or AI calls for deterministic searches. The existing Next.js dev server may run locally. A future deployment could serve the UI from Vercel while Chrome executes the searches.

The pilot dealer reports that the same references work across suppliers for a 40-part sample and nearly all appear at two or more suppliers. This is a useful benchmark, not a guarantee of equivalent products or universal catalogue coverage. Do not assume the spreadsheet is checked into the repository.

## 3. Existing code and compatibility

Start with these paths or their current equivalents.

| Area | Inspect |
|---|---|
| Toolchain | `package.json`, lockfiles, TypeScript, ESLint and Next.js configuration |
| UI | `app/page.tsx`, `app/search-client.tsx`, associated styles |
| Local routes | `app/api/search/`, `app/api/batch-search/`, `app/api/auth-sessions/` |
| Input and access checks | `lib/search-input.ts`, `lib/http-security.ts` |
| Supplier contracts | `lib/suppliers/index.ts`, `types.ts`, `search-runner.ts`, `normalization.ts` |
| Integrations | Supplier adapters, parsers, agent adapters, login manager, browser helpers and diagnostics under `lib/suppliers/` |
| Verification | `tests/`, `scripts/live-regression.ts`, login scripts and README evidence |

Preserve the Playwright baseline, including local session management, launch commands, existing search and batch behaviour. Preserve AI model selection and actual supplier coverage. Never silently substitute another method when an adapter is unavailable.

The extension may be absent, disconnected or disabled. In every case the existing application must still start, build and run its other methods. Do not weaken existing local-only route checks to enable extension messaging.

The previous README reported successful individual Playwright lookups for Tecno Garden, Errezeta and Kramp, and an access challenge on Granit. Verify against the current checkout. Historical observations do not count as current extension validation.

## 4. Phase plan and stopping points

Each phase has a deliverable and a verification target. Record pending live checks separately from implementation status. If the necessary access or equipment is missing, never substitute simulated success for live evidence.

### Phase 0 — Assessment and baseline

- Inspect the repository and trace one single search, one batch and one session check from UI to result.
- Identify pure browser-compatible code, transitive server dependencies, existing test coverage and the smallest integration points. Review WXT compatibility, package management and build isolation.
- Record existing limitations, including any process-global batch state, supplier failure propagation and browser launch overhead. Leave these unchanged for the benchmark unless a later phase specifically needs a fix.
- Run the available lint, type-check, offline tests and build commands where feasible. Inspect scripts first. Exclude live regression and login scripts. Record commands, versions, failures and limitations.
- Create the progress file with baseline evidence, supplier risks and a proposed plan. If it already exists, preserve earlier entries.

**Stop after the assessment.** The progress file is the only project file to create or edit in this phase. No scaffolding or dependency changes.

### Phase 1 — Extension foundation

- Add a small WXT Manifest V3 TypeScript extension under `extension/`. Use React only where useful. If WXT is unsuitable, document the concrete reason before choosing a simpler alternative.
- Establish origin-restricted messaging, extension detection, version negotiation and a small Italian connection indicator. Document manual installation and stable development extension ID configuration.
- Verify that the application works both with and without the extension. Test invalid origins, malformed messages and incompatible versions.

**Stop when the UI can report “Estensione connessa” with the actual version, or a clear unavailable state.** No supplier searches, batch scheduler or broad provider refactor.

### Phase 2 — Tecno Garden single search

- Trace the existing adapter and parser. Extract only the pure helpers necessary for this first integration.
- Implement the minimum tab ownership, authentication check, bounded navigation, extraction and result messaging needed for one code.
- Add a small development-only trigger in the existing UI. Render the response through existing offer components. Keep the existing default execution path intact.
- Test fixtures and compare a permitted live search such as `698369` with the supplier page and Playwright when available. Check the displayed net price, reference, package and stock.

**Stop after one complete supplier workflow.** Record what can be reused and any limitations before generalising.

### Phase 3 — Granit feasibility

- Review prior evidence and assess the permitted, user-initiated read-only workflow at `https://www.granit-parts.it/`.
- If supported, implement one reference lookup following Phase 2. If a challenge or explicit restriction appears, stop automated interaction for that supplier, surface a clear status and offer a manual link.
- Distinguish an unavailable test account from a confirmed restriction. If live access is missing, leave the integration unverified.

**Stop with a documented feasibility outcome.** A verified restriction is a valid result. It must not block other suppliers.

### Phase 4 — Errezeta Garden

- Implement single searches at `https://errezetagarden.com/`. Reuse the existing parser and conventions where feasible.
- Check authenticated versus public price, variant offers, manufacturer references, stock and packaging. Test an expired session and an empty result.
- Compare a representative code such as `35061504` with the existing implementation and the visible supplier page.

**Stop after recording parity and discrepancies for Errezeta.**

### Phase 5 — Kramp

- Implement permitted single searches at `https://www.kramp.com/shop-it/it`. Account for dynamic results, gross and net price labels, brand, quantities and alternative references.
- Check `698369` and `35061504` where available. Preserve uncertainty when suffixes or references differ. Treat historical no-match examples as candidates requiring revalidation.
- Apply the same restriction handling as for Granit. Keep future API integration possible without making it a dependency.

**Stop after recording Kramp results and outstanding limitations.**

### Phase 6 — Unified execution interface

- Consolidate the proven integration points into a small provider boundary. Replace temporary development triggers with one execution selector.
- Keep shared form input, offer presentation, matching, diagnostics and error semantics. Expose method-specific capabilities accurately.
- Isolate failures per supplier. Verify that one rejected lookup does not erase successful results. Prevent overlapping runs from corrupting the visible comparison.
- Run the existing application without the extension and verify Playwright and AI paths still work to the extent allowed by available tests.

**Stop after single-search method switching is verified.** Retain existing batch functionality and clearly indicate any unsupported method combinations.

### Phase 7 — Progressive batch searches

- Add an extension-owned queue with one active lookup per supplier, independent queues and a configurable global cap initially set to four.
- Start with the existing ten-code limit. Test smaller batches, progressive cell updates, deduplication, cancellation and partial results. Persist enough state for normal service worker suspension from the outset.
- Confirm that a fast supplier can start its next code before a slower supplier finishes the current one.

**Stop after a ten-code controlled test or a documented verification gap.** Leave the Playwright cap unchanged.

### Phase 7B — Dedicated Chrome execution window

- Add an optional unfocused normal window in the same regular profile for Chrome batches. Keep the current window as the comparison baseline and preserve the original app tab's authority.
- Use one selected progress page and the existing inactive supplier workflows. Verify ownership before dispatch and cleanup. Stop on lost execution context, preserve completed results and leave user-controlled tabs alone.
- Exercise both modes and interruption with controlled browser fixtures. Keep Granit in the supervised single-code workflow.

**Stop after the window checks and desktop verification instructions.** Full recovery belongs to Phase 8.

### Phase 8 — Reliability and recovery

- Test interruption during navigation, duplicate events, tab closure, service worker restart, UI refresh, lost connectivity, login expiry and cancellation races.
- Implement safe reconciliation, bounded retries, supplier pause and explicit resume. Clean up expired local state.
- After smaller runs are reliable, allow a configurable extension-only pilot limit of 40 distinct codes. Confirm bounded scheduling with fixtures before any user-requested live run.

**Stop with a recovery checklist and observed results.**

### Phase 9 — Benchmarking

- Add the lightweight comparison tools described below. Compare identical inputs and supplier subsets. Run offline scenarios and document the manual live protocol.
- Record discrepancies and reliability separately from speed. Preserve the baseline implementation. Avoid optimising one method mid-comparison.

**Stop with a reproducible report and outstanding data needs.**

### Phase 10 — Windows pilot

- Verify clean unpacked installation in Windows Chrome, connection, supplier permissions, Italian formatting, representative searches, interruption and recovery.
- Test concurrent normal browser use and an extension update. Record Chrome version, operating system, extension version and observed disruption.
- If Windows access is unavailable, supply exact manual steps and mark this phase as pending live validation. Automated Chromium tests alone do not establish Windows Chrome compatibility.

**Stop after documenting evidence and unresolved issues.**

### Phase 11 — Architecture decision

Compare extension, existing Playwright, possible hosted Playwright and a hybrid approach using the collected evidence. Account for correctness, supplier coverage, authentication burden, maintenance, update distribution, operator disruption, privacy and operating cost. Distinguish measured local performance from projected VPS performance.

**Stop with a reasoned recommendation and follow-up backlog.** No migration, deployment or commercial release in this phase.

## 5. Architecture and build boundaries

Keep the existing Next.js project at the repository root unless inspection establishes a concrete reason to move it. Suggested locations follow.

| Location | Responsibility |
|---|---|
| `app/` | Existing Italian interface and local API routes |
| `lib/providers/` | Client-facing execution adapters introduced in Phase 6 |
| `lib/suppliers/` | Existing Playwright and agent implementations, parsers and domain types |
| `lib/shared/` | Browser-safe contracts and helpers where extraction is useful |
| `extension/entrypoints/` | Background service worker, content scripts and optional extension UI |
| `extension/suppliers/` | Packaged navigation and extraction for each supplier |
| `extension/messaging/` | Protocol, validation and connection handling |
| `extension/queue/` and `extension/storage/` | Task scheduling, state and recovery |
| `tests/` or extension-local tests | Pure fixtures, scheduler tests and controlled browser tests |

Keep Node, Playwright, filesystem, database, server-side OpenAI and private environment dependencies outside the extension import graph. Avoid importing registry modules that pull server dependencies into otherwise pure parsers. Keep generated build directories and browser profiles out of Git. Avoid changing the root toolchain or lockfile strategy unnecessarily.

At Phase 6 expose the smallest useful set of operations for capabilities, session checks, single lookup, batch start, progress subscription or polling, status retrieval and cancellation. Map existing methods to existing routes. Let Chrome execute browser operations locally. Preserve polling where already used and translate extension events into the same UI state. An event must identify its method, run, task and supplier so late results cannot overwrite another run.

Share domain types, Italian money parsing, classification, diagnostics, matching and validated raw-product parsing. Browser-specific navigation and lifecycle code should remain independent. Avoid a shared abstraction that requires Playwright objects in content scripts. Do not copy entire parsers into the extension.

## 6. Messaging, permissions and privacy

Support the repository's actual development origin, including `http://localhost:3000` and `http://127.0.0.1:3000` where used. Explicitly configure permitted origins per build. Keep development origins out of production builds. Use a scoped external messaging interface or a narrowly scoped content script bridge. Validate the exact sender origin at runtime, including port, as well as browser-level restrictions.

Use a versioned, typed, runtime-validated protocol. The following vocabulary is illustrative. Implement only messages needed by the current phase.

| Direction | Operations |
|---|---|
| UI requests | `PING`, `GET_SESSION_STATUS`, `OPEN_SUPPLIER_LOGIN`, `START_SEARCH`, `START_BATCH`, `GET_BATCH_STATUS`, `CANCEL_BATCH`, `RETRY_TASK` |
| Extension events | `READY`, `TASK_STARTED`, `TASK_COMPLETED`, `TASK_FAILED`, `BATCH_PROGRESS`, `BATCH_COMPLETED`, `BATCH_CANCELLED` |

- Include protocol version, request ID and relevant run, task and attempt IDs. Reject unknown operations, invalid supplier IDs, oversized payloads and malformed references. Bound message sizes and response time.
- Accept supplier responses only from the expected extension-owned tab, frame, allowed origin and current navigation or attempt. Validate result URLs before rendering. Treat page content as untrusted text.
- The web app can request predefined operations only. Never accept arbitrary JavaScript, selectors, URLs or browser commands. Construct permitted URLs inside packaged connectors.
- Use only necessary permissions. Prefer optional per-supplier host access activated by a user gesture. Avoid broad host access, browsing history and cookie permissions. Document each permission and test refusal and revocation.
- Keep executable code packaged. No remote code, dynamic evaluation, embedded secrets, private signing keys, hidden telemetry or unsupported keep-alive tricks.
- Supplier credentials, cookies, tokens, MFA codes and Playwright session files must never enter extension messages, logs, exports or the web backend. Use normal interactive login on supplier pages. Keep pilot data local, scope stored results to the relevant user and clear stale or disconnected account data. Provide an explicit clear action for retained runs.
- Document development ID configuration and reconnection after reload. Missing or incompatible extensions should disable only affected actions.

## 7. Supplier behaviour and safety

Use the current repository's supplier identifiers. Inspect actual portal structure before adopting selectors or URLs. Begin with `https://www.tecnogarden.com/` for Phase 2 and the supplier sites listed in Phases 3–5.

### Authorised, read-only operation

Every live lookup must follow a user request or an explicitly initiated, bounded batch. Respect supplier conditions, account scope, access controls and rate limits. Do not run automatic catalogue harvesting or unsolicited live tests. Never modify carts, place orders, alter customer settings or submit credentials. Do not bypass CAPTCHAs, challenges or access restrictions. Stop the affected queue if restricted and offer a normal manual link.

### Tabs and authentication

- Maintain at most one working tab per active supplier initially. Reuse only tabs created by the extension for this purpose. Never navigate or close an unrelated user tab. Stop treating a working tab as owned if the user takes it over or it navigates outside the expected workflow.
- Prefer inactive tabs and avoid stealing focus. Optional tab grouping must justify any extra permissions. Clean up owned resources after completion or cancellation.
- Detect login through reliable page indicators. Use `authenticated`, `login_required`, `unknown`, `checking`, `access_restricted`, `unavailable` or `unsupported` as appropriate. A missing price or timeout alone does not establish logout.
- Let the employee open the normal login page and explicitly recheck. Pause only the affected supplier. Verify account continuity before mixing new offers with old results. If the account changes, invalidate affected results or start a fresh run.
- Wait for bounded, meaningful navigation and DOM conditions. Use observers where helpful. Confirm a fresh response for the current query, including repeated searches and single-page navigation. Never carry previous results into the next query.

### Product interpretation

Preserve references as strings, including leading zeros, slashes, hyphens and suffixes. Trim surrounding whitespace, deduplicate identical inputs and preserve input order. Do not silently drop invalid codes. Use the existing validation rules consistently across execution methods.

Keep all relevant offers. Separate exact reference, original, aftermarket, compatible, uncertain and unrelated results using the existing model. Preserve raw reference evidence. Do not equate products solely because they appeared under the same query.

For each offer retain supplier, query, returned SKU, supporting references, description, brand, product URL, retrieval time, match confidence, price basis, currency, VAT treatment, quantity basis, pack size and availability where known. Preserve distinct net, gross and retail figures. Missing prices remain unknown, never zero. Distinguish stock count, immediate availability, expected availability and unknown stock. Exclude ambiguous prices, units and uncertain matches from automatic cheapest-offer ranking.

Require positive evidence for `no_matches`. Differentiate an empty result from partial extraction, unexpected markup, login expiry, access restriction, timeout and unsupported functionality. A price selector failure must never be shown as “out of stock”.

## 8. UI, batch execution and recovery

Keep existing styling and Italian user-facing text. Use **Playwright**, **Chrome Extension** and **Agente AI** in the unified selector. Preserve pasted references and supplier selections where supported. Explain unsupported combinations and block conflicting runs. Show extension version, connection state, permission status and per-supplier session state. Provide installation guidance when absent.

Examples include “Estensione non installata”, “Versione non compatibile”, “Accesso richiesto”, “Ricerca in corso”, “Risultato parziale”, “Verifica necessaria”, “Accesso limitato” and “Ricerca annullata”.

For a batch, show one row per requested code and per-supplier progress with expandable offers or equivalent existing components. Display completed versus requested task counts, distinct errors and per-task retry eligibility. Do not wait for the slowest supplier to render a successful cell.

- A batch of 40 distinct codes and four selected suppliers has 160 logical tasks. It must not create 160 tabs. Report unsupported or blocked combinations explicitly. Keep counts consistent even when a queue is paused.
- Persist the job, task identifiers, current attempt, ownership, timestamps and terminal results. Use extension storage or IndexedDB appropriate to the lifetime. In-memory state alone cannot survive service worker suspension.
- Use event-driven dispatch and bounded timeouts. Enforce concurrency and supplier pacing. Limit retries to transient errors. Do not retry restrictions automatically. Prevent duplicate execution after reconnect or repeated messages.
- On worker wake, reconcile persisted state with current owned tabs and results before dispatching. Rebuild the UI from a snapshot after refresh, then resume events. If possible, continue an initiated batch when the application tab closes. Document limitations of inactive tabs, sleep and browser shutdown.
- On cancellation stop dispatch, invalidate pending callbacks, clean up owned work and preserve completed results. Never let a late response revive a cancelled batch. After a browser restart require explicit resume for interrupted work. Expire stale jobs and clear obsolete records.

## 9. Diagnostics, tests and comparison protocol

Reuse diagnostic definitions. Add missing distinctions for extension unavailable, version mismatch, permission denied, login required, access restricted, search control missing, timeout, unexpected layout, code mismatch, invalid or missing price, unknown stock, ambiguous match, closed tab, cancellation and unexpected connector failure.

Keep local diagnostics separate from commercial results. Record run and task IDs, execution method, supplier, connector and extension versions, timestamps, elapsed time, terminal status, offer count, exact match count, price and availability extraction status, retry count and diagnostic codes. Do not persist full authenticated pages, screenshots or raw credentials. Use only synthetic or sanitised fixtures.

### Automated coverage

- **Domain** — code preservation, Italian decimal formats, net versus retail labels, VAT, packaging, multiple offers, missing fields, wrong reference and uncertain suffixes.
- **Protocol** — invalid origin, malformed and oversized requests, unknown command, wrong tab, incompatible version, disconnection, replay and late messages.
- **Scheduler** — one and multiple products, one and multiple suppliers, independent progress, concurrency bounds, rejection isolation, cancellation, login pause, worker suspension, state recovery and duplicate prevention.
- **Connectors** — valid, partial, explicitly empty, unavailable, logged-out, restricted and changed-layout fixtures. Include a stale-result case and a fixture where a retail price remains visible after the net label disappears.
- **Browser** — where practical, load the built extension in a dedicated Playwright Chromium context against controlled test pages. Keep test permissions isolated from release builds. Never require real dealer accounts for CI.

### Live benchmark

Use the same reference list, supplier subset, quantities, account conditions and comparable sessions for each supported method. Start each live method explicitly. Separate cold and warm runs. Record execution order and timing, since prices and stock may change. Check correctness against the visible supplier offer, not just agreement between two methods.

| Stage | Inputs | Purpose |
|---|---|---|
| A | 1 code, 1 supplier | Verify the complete path |
| B | 1 code, up to 4 suppliers | Verify independent results and unavailable states |
| C | 5 codes | Check progressive updates and cancellation |
| D | 10 codes | Compare equivalent supported runs |
| E | 40 codes | Controlled extension workload after smaller tests |
| F | Repeat on another day | Check repeatability and login recovery |
| G | 10 codes on Windows | Verify real dealer usability |

Candidate references include `491588`, `698369`, `310090`, `310057`, `310192`, `17211ZE7W03`, `42411200623`, `42371200621`, `182004341/1`, `182004340/1`, `GX23227` and `M154061`. Include leading-zero synthetic fixtures. Do not invent the rest of the 40-code dataset.

Report end-to-end duration, time to first useful result, task completion and error counts, median and mean duration, supported coverage and manually verified correctness. Show sample sizes and label any percentiles. Keep blocked, unsupported and skipped tasks visible. Do not count them as successful or silently exclude them from coverage. Compare common subsets separately. If the baseline needs four ten-code runs, label this difference explicitly. Never fabricate results. A sanitised JSON or CSV export is useful if straightforward.

## 10. Developer documentation and handoff

Preserve existing commands. Prefer root scripts `npm run extension:dev`, `npm run extension:build`, `npm run extension:check` and `npm run extension:test`, or document working equivalents. Explain how to run Next.js and the extension independently, build the unpacked version and load the exact output directory via `chrome://extensions/` → **Developer mode** → **Load unpacked**. Explain that a development browser profile may lack the dealer's regular sessions.

Document origin and ID configuration, updates, supplier permissions, login, first lookup, batch controls, diagnostics, content script and service worker debugging, Windows validation and adding a supplier. List only commands actually introduced or verified. Keep live regression separate from ordinary builds and tests.

At each phase end, append an entry to `docs/chrome-extension-progress.md` using this template. Maintain a current supplier matrix alongside the chronological entries.

```markdown
## Phase N — Title and date

- Status — complete / partial / blocked / awaiting live verification
- Scope completed and files changed
- Decisions, reasons and deviations
- Baseline impact and existing behaviour preserved
- Commands run and observed outcomes
- Live checks performed, environment and evidence
- Known limitations and outstanding manual steps
- Recommended next phase, without starting it

| Supplier | Implemented | Offline tests | Live authenticated | Repeated reliability | Windows | Limitations |
|---|---|---|---|---|---|---|
| Tecno Garden | Pending | Pending | Pending | Pending | Pending | |
| Granit Parts | Pending | Pending | Pending | Pending | Pending | |
| Errezeta Garden | Pending | Pending | Pending | Pending | Pending | |
| Kramp | Pending | Pending | Pending | Pending | Pending | |
```

In the chat response, summarise changes, evidence, remaining risks and the exact next manual check. At the final decision phase include the supplier matrix, measured comparison, architectural trade-offs and follow-up backlog. Keep implementation, fixture success, live verification, repeated reliability and production readiness distinct.

## 11. Outside this pilot

Defer production multi-tenancy, database migration, SaaS authentication, billing, VPS deployment, Docker, Redis, BullMQ, native desktop software, supplier API onboarding, AI matching, vector search, catalogue harvesting, automatic price refreshes, production telemetry, Chrome Web Store submission and unrelated design changes. Do not optimise Playwright solely to improve its benchmark. Document future improvements separately.

The pilot is complete when the team can make an evidence-based decision about the execution architecture, including any supplier or platform limitations that remain unresolved.
