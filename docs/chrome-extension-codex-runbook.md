# Ricambi Chiari — Codex runbook for VS Code

**12 numbered steps plus Step 8B · 6 chats · one repository**

Open `price_comparer` in VS Code. Put the existing specification at `docs/chrome-extension-specification.md`. Keep this guide open beside Codex. Codex creates the progress file in Step 1.

**Start with Step 1 in your current project chat.** Paste only one prompt at a time. Step 1 corresponds to Phase 0 because the specification counts from zero.

| Chat | Steps | When to open it | Purpose |
|---|---|---|---|
| 1 | 1 | Current project chat | Baseline |
| 2 | 2–3 | New at Step 2 | Extension and first lookup |
| 3 | 4–6 | New at Step 4 | Remaining suppliers |
| 4 | 7–9 including 8B | New at Step 7 | Shared UI, batches, execution window and recovery |
| 5 | 10–11 | New at Step 10 | Measurements and Windows pilot |
| 6 | 12 | New at Step 12 | Independent decision |

**New chat** means a fresh Codex conversation with the same VS Code folder open. Keep the same files and Git branch. You do not need to paste the specification again.

## How to finish each step

1. Wait for Codex to finish. Follow **Your check**. When testing an unpacked build, follow the rebuild instructions, reload the extension in Chrome and refresh the app.
2. If you did a manual test, use the result prompt below in the **same chat** before moving on. Skip this if Codex already recorded all the evidence.
3. If something breaks, use the repair prompt below. Record unavailable live checks as pending. Continue with independent work, but fix a broken prerequisite before starting a step that depends on it.

### Record a manual result

Replace the brackets with what actually happened. Never paste passwords, cookies or session files.

```text
Manual result for this phase: [supplier, code, check, outcome and pending checks].
Update only docs/chrome-extension-progress.md and its supplier matrix.
Distinguish my observations from automated tests. Stop here.
```

### Repair a failed step

```text
Stay in the current phase. I expected [expected behaviour].
Instead I saw [actual behaviour or sanitised error].
Reproduce if possible, fix the specific regression, run relevant checks and
update the progress file. Give me the exact retest steps. Stop here.
```

If you accidentally start a new chat, paste the current step's full prompt again. Add “Check the progress file and working tree first. Resume only what remains in this phase.”

---

## Step 1 — Assessment and baseline

**Codex chat 1.** Use your current Codex project chat in VS Code.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md if it exists. Inspect the current code first.
Work only on Phase 0 — Assessment and baseline.

Trace the existing search, batch and login flows. Identify reusable parsers and
server-only dependencies. Run the offline baseline checks and record existing
failures. Create docs/chrome-extension-progress.md with your assessment, risks
and proposed sequence. This progress file is the only project file you may
edit. Do not install the extension or change application code.

Do not start live supplier searches, commit, push or deploy. Stop after Phase 0.
```

**Your check.** Check that the progress file exists. Read the baseline failures so you can distinguish them from new ones. No Chrome test yet.

---

## Step 2 — Extension foundation

**Codex chat 2.** Start a new chat in the same project.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 1 — Extension foundation.

Build the minimal WXT extension, secure local messaging, version check and
Italian connection indicator. Keep the existing app usable without the
extension. No supplier logic yet. Give me the exact terminal commands, unpacked
build folder, extension ID configuration and reload steps for my Mac.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 1.
```

**Your check.** Follow the returned commands. Load the build folder through chrome://extensions/ → Developer mode → Load unpacked. In the app check that disabling the extension shows it as unavailable and enabling it restores the connected status after refresh.

---

## Step 3 — Tecno Garden single search

**Codex chat 2.** Stay in the same chat as Step 2.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 2 — Tecno Garden single search.

Implement one Tecno Garden lookup using a dedicated tab, my existing Chrome
session and the shared parser. Add only the temporary UI trigger required to
test it. Give me the exact steps to test 698369 and compare it with Playwright.
No batch code.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 2.
```

**Your check.** Rebuild and reload if required. Sign in directly on Tecno Garden. Search 698369. Compare reference, net price, pack size and stock against the actual supplier page. Confirm your own tab was left untouched.

---

## Step 4 — Granit feasibility

**Codex chat 3.** Start a new chat in the same project.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 3 — Granit feasibility.

Assess Granit first using the prior findings and the Phase 2 pattern. Implement
a permitted single lookup if available. If an access challenge appears, stop
that connector, show a restricted status and offer a manual link. Distinguish
missing access from a confirmed block. Give me a manual check.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 3.
```

**Your check.** Try one permitted lookup if possible. A clear restriction with a working manual link is an acceptable outcome. Record it and continue to Step 5. Do not retry a challenge.

---

## Step 5 — Errezeta Garden

**Codex chat 3.** Stay in the same chat as Step 4.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 4 — Errezeta Garden.

Implement Errezeta Garden single search with the shared parser. Test public
versus authenticated prices, multiple offers, packaging, no results and expired
sessions. Give me a manual comparison for 35061504.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 4.
```

**Your check.** Check 35061504 against the signed-in supplier page. Look for missing offers and confirm a login problem is never presented as zero matches.

---

## Step 6 — Kramp

**Codex chat 3.** Stay in the same chat as Step 5.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 5 — Kramp.

Implement Kramp single search. Verify fresh dynamic results, net versus gross
price, package units and cautious handling of reference suffixes. Use 698369
and 35061504 for the manual checklist. Respect access restrictions. Leave
official API work out of scope.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 5.
```

**Your check.** Search both codes in sequence. Check that results change and uncertain matches remain flagged. Review the supplier matrix for all four portals.

---

## Step 7 — Unified execution interface

**Codex chat 4.** Start a new chat in the same project.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 6 — Unified execution interface.

Replace the temporary triggers with one Italian method selector for Playwright,
Chrome Extension and Agente AI. Preserve the existing defaults, inputs and
offer display. Show actual capabilities. Isolate supplier errors and never
silently switch methods. Leave extension batch scheduling for Phase 7.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 6.
```

**Your check.** Switch methods with the same code. Check that inputs survive, old results cannot overwrite a new run and an unavailable supplier does not erase the others. Disable the extension and confirm Playwright still works. A paid AI run is optional.

---

## Step 8 — Progressive batch searches

**Codex chat 4.** Stay in the same chat as Step 7.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 7 — Progressive batch searches.

Implement independent supplier queues, one active task per supplier, a global
cap of four, progressive per-cell results, deduplication, cancellation and
initial persistent state. Keep the ten-code limit. Test slow and failed
suppliers with fixtures. Give me a five-code and ten-code manual checklist.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 7.
```

**Your check.** Start with five codes and two supported suppliers. Watch the faster supplier advance independently. Cancel partway and check completed results remain. Then try ten codes. Keep the 40-code run for later.

---

## Step 8B — Dedicated Chrome execution window

**Codex chat 4.** Use the same chat as Step 8. This intermediate step is Phase 7B.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the existing Phase 7 scheduler,
tab ownership and batch UI. Work only on Phase 7B.

Add an optional separate, unfocused normal Chrome window in the same profile.
Keep current-window execution available. Preserve app authority, select a
bundled progress page and use inactive supplier tabs. Support safe return,
cancellation, interruption and individual cleanup. Leave personal tabs alone.
Preserve the ten-code limit, single searches and foreground-only Granit.

Run offline tests for both modes and window ownership. Document the results
and manual checks. No independent live searches, commits, pushes or deployment.
Stop before Phase 8.
```

**Your check.** [Compare both modes with five codes and two suppliers](chrome-extension-progress.md#phase-7b--dedicated-chrome-execution-window-2026-12-29). Check normal work, manual minimisation, interruption, cancellation and personal tabs.

---

## Step 9 — Reliability and recovery

**Codex chat 4.** Stay in the same chat as Step 8.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 8 — Reliability and recovery.

Test and fix recovery after UI refresh, worker suspension, tab closure,
duplicate events, login expiry and cancellation. Verify a 40-code batch with
fixtures. Enable the configurable extension-only 40-code pilot limit only if
the smaller tests support it. Preserve Playwright limits.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 8.
```

**Your check.** Refresh during a small batch. Check for missing or duplicate results. Cancel and confirm no new tasks start. If recovery is unreliable, keep the smaller limit and fix it before a larger live test.

---

## Step 10 — Benchmarking

**Codex chat 5.** Start a new chat in the same project.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 9 — Benchmarking.

Add lightweight local benchmarking and a sanitised comparison report. Use the
same supported suppliers and codes across methods. Measure time to first useful
result, total time, failures and verified correctness. Run fixtures and give me
a manual protocol for the 40-code sample. Do not start live searches or invent
results.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 9.
```

**Your check.** Compare the same ten codes first. Check prices against supplier pages. If ready, run the larger sample within the permitted limits. Label four Playwright batches of ten separately from one extension batch of 40. Repeat on another day if feasible.

---

## Step 11 — Windows pilot

**Codex chat 5.** Stay in the same chat as Step 10.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 10 — Windows pilot.

Prepare a short Windows Chrome pilot checklist for Viasanti in Italian. Cover
the exact build folder, how the dealer reaches the Next.js app, allowed origin,
extension ID, first lookup, ten-code run, interruption, update and removal.
Explain what must run on Windows given the current localhost binding. Do not
expose local routes publicly or weaken origin checks. Record only observed
results.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 10.
```

**Your check.** Run the checklist on an authorised Windows PC. Remember that localhost on that PC refers to the PC itself. If no Windows PC is available, mark the pilot pending and proceed to a provisional decision.

---

## Step 12 — Architecture decision

**Codex chat 6.** Start a new chat in the same project for an independent review.

**Paste this prompt**

```text
Read AGENTS.md, README.md, docs/chrome-extension-specification.md and
docs/chrome-extension-progress.md. Inspect the current code first.
Work only on Phase 11 — Architecture decision.

Independently review the current implementation and recorded evidence. Compare
extension, local Playwright, projected VPS Playwright and hybrid options. Give
one recommendation, the strongest reason against it, and the next three
priorities. Separate measurements from assumptions. Include supplier coverage,
unresolved Windows checks and any missing live evidence. Update only the
progress file. Do not change application code or deploy anything.

Run applicable offline checks and record results, limitations and remaining
manual checks in docs/chrome-extension-progress.md.
Do not start live supplier searches, commit, push or deploy. Stop after Phase 11.
```

**Your check.** Read the recommendation and the missing evidence. Stop here. Decide on production architecture before commissioning further development.

