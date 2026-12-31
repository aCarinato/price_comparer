# Ricambi Chiari · Viasanti private pilot

## Purchasing comparison · web update 0.10.0

Publish the reviewed Next.js changes through GitHub and Vercel with the existing pilot setting, protection and production origin. Finish active searches and refresh the page. **Keep the installed extension, either 0.9.4 or 0.9.5.** The comparison and Kramp stock correction run in the page. The deployment does not install extension files. Diagnostics report the web package version, installed extension version and protocol independently, for example `App 0.10.0 · Estensione 0.9.4 · Protocollo app 1`.

**Optional extension 0.9.5** changes Granit multi-code searches. If at least one price is expected but every result lacks both list and customer prices, 0.9.4 may leave the tab open and pause remaining Granit codes. Version 0.9.5 keeps the partial result, attempts to close its own tab and continues with unstarted codes. It rechecks the progress tab once after one second during a foreground transition. It can still pause when the window stays unavailable or tab ownership or cleanup is uncertain. Its progress page indicates automatic continuation. Single-code inspection remains available. To enable these changes, use the separate in-place extension update below.

For an offline check with an existing ZIP, run these commands from the repository root. Set the origin and ZIP version to those of the package under test. The browser intercepts the requests locally. The screenshot directory is optional.

```bash
NEXT_PUBLIC_APP_MODE=pilot npm run build
PILOT_APP_ORIGIN=https://price-comparer-nine.vercel.app PILOT_TEST_EXTENSION_VERSION=0.9.4 COMPARISON_SCREENSHOTS=dist/comparison-0.10.0 npm run test:pilot:offline
```

Use the [comparison rules and regression checklist](results-comparison.md) before the handover. The initial setup and packaging instructions below apply to new installations or a separate extension release.

## Initial release order

1. Review the implementation, dependency audit and automated results in the [progress log](chrome-extension-progress.md). Run the checks below on the revision to release.
2. After review, push that revision to GitHub. Import **one** root Next.js project in Vercel.
3. Set pilot mode and configure access protection, including production. Deploy and verify the access controls. Record the final stable HTTPS origin after sign-in and any redirects.
4. Build the extension for that exact origin, generate the ZIP and check the printed origin, ID and version. Keep a private copy labelled with origin and commit for rollback.
5. Install in a clean Chrome profile and complete the smoke tests with authorised supplier accounts. Only then install on the customer's machine, repeat connectivity and a supervised comparison, and share the [Italian quick guide](viasanti-guida-rapida.md).

## Architecture and requirements

Vercel serves the app and its static assets. After Vercel grants access, the page connects directly to the unpacked Manifest V3 extension in the user's Chrome profile. The extension opens supplier tabs, checks existing sessions and reads offers. Comparison and diagnostics run in the browser. There is no application account store, database, remote browser, extension server or automated order submission.

Use a current **Node.js 22.x** patch, at least **22.13**, with npm. Select [22.x on Vercel](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions). The Mac release workstation also needs `zip` and `unzip` on PATH. Customer machines need current desktop Google Chrome on Windows or macOS with unpacked extensions allowed by company policy. They need no Node installation. Use a separate work profile for each user. Never distribute a Chrome profile or login data.

## Local development and verification

Run from the repository root. Start in a clean shell without Vercel variables. Root and extension use independent lockfiles. Run these installs in a clean checkout, as `npm ci` replaces its target's installed packages.

```bash
node --version
npm --version
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

These root checks require neither WXT nor a browser installation. To exercise the original local application, leave `NEXT_PUBLIC_APP_MODE` unset. Install Chromium for local Playwright and browser tests. Local AI additionally requires the developer's own OpenAI configuration. Keep all secrets and local state out of Git.

```bash
npm run playwright:install
npm --prefix extension ci
npm run extension:check
npm run extension:build
npm run extension:build:production
npm run extension:test:browser
npm run test:kramp:offline
npm run test:search:offline
npm run dev
```

Open `http://127.0.0.1:3000` or `http://localhost:3000`. Load the local build listed below in a development profile if testing Chrome. Local Playwright may verify existing local sessions. Run browser fixtures in a clean checkout before starting development. Stop the development server before switching builds in that checkout.

| Root command | Location under `extension/.output/` | External connections |
| --- | --- | --- |
| `npm run extension:build` | `chrome-mv3-pilot` | The two HTTP development origins above |
| `npm run extension:build:production` | `chrome-mv3` | None. Supplier permissions are absent. |
| `npm run extension:build:pilot` | `chrome-mv3-hosted` | Exactly one specified HTTPS origin |

All builds keep the same ID. Use different Chrome profiles for local and hosted builds.

### Offline pilot rehearsal

Run after the installs above, with no live credentials. The example uses a reserved test host intercepted in Chromium. This builds a **test-only ZIP** at the same path as a real release. Use an isolated copy and keep it out of customer distribution.

```bash
NEXT_PUBLIC_APP_MODE=pilot npm run build
PILOT_APP_ORIGIN=https://viasanti-fixture.example npm run extension:package:pilot
PILOT_APP_ORIGIN=https://viasanti-fixture.example npm run test:pilot:offline
NEXT_PUBLIC_APP_MODE=pilot npm run start -- --port 3210
```

In a second terminal run `node scripts/check-pilot-routes.mjs 3210`. Stop the temporary server with Ctrl+C. Expect empty 404s for the ten method checks below. The unmodified hosted ZIP deliberately rejects the loopback app. The offline HTTPS fixture exercises connectivity. Rebuild without the mode variable to return to the local UI.

## Vercel setup

Git import can detect WXT's Vite toolchain and second package file as another application. Choose **Import single project**. Select the root web application only. The extension is a Chrome package built manually. Both directories stay in the repository to share types, supplier definitions and the messaging contract. No Services configuration, bindings, rewrites, secondary project, CLI or special output override is needed.

| Setting | Value |
| --- | --- |
| Application preset | Next.js |
| Root directory | `./` |
| Node.js | 22.x |
| Install | `npm ci` from the root lockfile |
| Build | `npm run build` |
| Output | Next.js default, leave override off |
| Production branch | Reviewed GitHub release branch, normally `main` |
| Production and Preview environment variable | `NEXT_PUBLIC_APP_MODE=pilot` |
| System environment variables | Keep [Vercel system variables](https://vercel.com/docs/environment-variables/system-environment-variables) exposed for deployment detection. |
| Deployment Protection | Cover **All Deployments**, including the production domain and aliases. |

Set the mode on any additional hosted environment too. A missing mode on detected Vercel builds or an invalid value fails configuration. The mode is compiled into both the page and server. Redeploy after changing it. Never set `PILOT_APP_ORIGIN` on Vercel. Only the local hosted extension build needs it. No supplier passwords, OpenAI key, browser install, profiles, extension build or database are needed for hosting.

**Keep production private from the first deployment.** Configure [Vercel Deployment Protection](https://vercel.com/docs/deployment-protection) with access for authorised employees, such as Vercel Authentication for users granted access or password protection if available. Standard Protection can leave production domains public. Use the All Deployments scope. If import deploys immediately, arrange protection through team defaults before import or pause until a private first deployment is possible. Check plan availability and remove public exceptions. Avoid bypass URLs and tokens. Test unauthorised and authorised access on the production domain, deployment aliases and previews. Stop if a visitor can reach the app without authorisation.

## Build the customer extension on the Mac

Replace `https://example.vercel.app` with the **stable production origin**. Use the final lowercase HTTPS hostname, including any required subdomain. A trailing slash is fine. Exclude credentials, paths, query strings, fragments, explicit ports, wildcards, IP addresses, temporary preview URLs and protection links.

```bash
npm --prefix extension ci
npm run extension:check
PILOT_APP_ORIGIN=https://example.vercel.app npm run extension:build:pilot
PILOT_APP_ORIGIN=https://example.vercel.app npm run extension:package:pilot
```

Packaging includes a fresh build. The separate build command is useful for inspection. Wait for a successful **Verified** summary and check the origin, version **0.9.5**, ID **iecaedgjnjaihdmjignbdnkkbkemnmkd** and protocol **1**. The resulting archive is `dist/ricambi-chiari-extension-0.9.5.zip`. A failed run can leave an older file at that path. Never ship a ZIP based on its name alone.

The verifier checks the public key, manifest version, permission lists and messaging origin. The packager verifies the ZIP entry list, integrity and extracted bytes. Only compiled files are included, with `manifest.json` at archive root. Keep the ZIP private. Distribute it over a trusted channel after smoke testing. The public key stabilises the ID. It does not authenticate the source of an unpacked ZIP.

## Installation and access

1. In a clean, regular Chrome work profile, open the protected link. Confirm **Beta**, a short connection check and installation guidance while the extension is absent.
2. On **Windows**, right-click the ZIP, choose **Extract All** and place the contents in a permanent folder such as `%LOCALAPPDATA%\RicambiChiari\Extension`. On **macOS**, double-click the ZIP in Finder and move the extracted folder to a permanent location such as `~/Applications/RicambiChiari/Extension`.
3. Open `chrome://extensions/`, enable **Developer mode** (**Modalità sviluppatore**), choose **Load unpacked** (**Carica estensione non pacchettizzata**) and select the directory directly containing `manifest.json`. Keep that directory in place. If company policy prevents installation, consult the administrator.
4. Confirm **Ricambi Chiari — Beta**, version and ID. Open the protected production URL in the same profile. Reload or choose **Riprova**. Expect **Estensione connessa** and the version of the installed ZIP. **Copia informazioni diagnostiche** shows app version, extension version and protocol when pasted into a local editor.
5. Select each required supplier and press **Abilita** when prompted. Check the site before confirming in Chrome. Inspect **Details → Site access** in `chrome://extensions/`. **Sito abilitato** indicates permission. **Verifica** or **Ricontrolla** checks login. Sign in directly via **Accedi** or **Apri sito** in this profile. A recent successful check can be reused for two minutes on reselection.
6. Required extension permissions are `storage` and `alarms`. Optional permissions are `scripting`, `webRequest` and HTTPS access to individual sites on `www.tecnogarden.com`, `errezetagarden.com`, `www.kramp.com` and `www.granit-parts.it`. No all-sites grant is needed. The hosted app origin is authorised for messaging only.

## Manual release checklist

Use only approved test accounts. Keep the original application tab open. Stop on any access-control failure, unexpected data transfer, wrong product/price association, or interference with personal tabs.

- [ ] In a signed-out private window verify the access challenge on the production URL, aliases and previews. In an authorised regular profile verify the final address is exactly the packaged origin, the Italian Beta UI appears, and there is no method selector, local login, Playwright or AI control.
- [ ] In an authorised session verify these paths on the deployed host return an empty 404 after protection. Use browser developer tools to issue same-origin requests with an empty JSON object for POST and PUT. Avoid real codes or credentials. A protection redirect alone does not test the app.

  | Path | Methods to check |
  | --- | --- |
  | `/api/auth-sessions` | GET, HEAD, POST, PUT, DELETE |
  | `/api/search` | POST |
  | `/api/batch-search` | GET, HEAD, POST, DELETE |

- [ ] Check the extension absent, disabled, enabled and reconnected states. Confirm the ID, both versions, protocol and separate-window default. The installed hosted connector must ignore previews and localhost. An incompatible connector must never start a search.
- [ ] Deny one optional site request, verify the site remains blocked, then enable it. Check all four logins. Test an expired session, sign back into the same account, recheck and use **Riprova ricerca** when offered. Confirm only the indicated supplier/code repeats.
- [ ] Compare one code such as `698369` with the portals. Compare the same articles, manufacturer references, availability, quantities, units, gross/net prices, VAT, discounts and warnings. For Kramp expand **Netto** and distinguish the active promotion from a struck-out price. Check Granit after prices and stock have loaded.
- [ ] Run a five-code comparison across all four suppliers, for example `698369`, `35061504`, `182004340/1`, `182004340/10`, `35061508`. Verify 20 tasks and their individual results. Check that the two suffixes stay distinct. Check the exact article codes, supplier references and unverified suggestions separately in both the summary and the expanded results. If only suggestions appear, verify that the app prompts the user to check the suffix. Check ten-code acceptance and eleven-code rejection. Multiple codes with Granit must require **Finestra separata**. Keep it visible and allow Granit to come forward.
- [ ] Check confirmed no matches, missing prices, partial data, alternative references and blocked access. A completed task may still have missing commercial data. Compare actual portal values at test time. Never assume a fixed price from an earlier run.
- [ ] Check that Kramp’s warehouse statement followed by an order cutoff and `1 il DD/MM` stays visible under **Solo disponibili**. Compare the full wording in the expanded details.
- [ ] Try several Granit codes with all expected prices missing. Verify that partial offers remain visible. With 0.9.4 follow the manual resume prompt if shown. With 0.9.5 verify automatic continuation when the extension can close its own tabs and return to progress. A single-code search should still leave its tab available for inspection.
- [ ] Refresh the app during a batch, check progress and results in the same tab, then test cancellation. Select another tab in the separate window between Granit codes and leave it selected for a few seconds. Verify that Granit pauses without taking over the selected tab. When other searches finish, verify **Da riprendere** and the deadline. In another run close the separate work window, inspect leftover tabs and confirm **Riprendi ricerca** only starts previously unstarted work. Check **Cancella risultati** before changing accounts.
- [ ] In the app's Network panel check startup, permission checks, login status, search, restore, images and diagnostic copy. Expect no local API traffic, commercial data in requests to the app host, supplier images through `/_next/image`, or automatic diagnostic uploads. Check clipboard success and manual fallback. Review Vercel logs for unexpected data without exporting sensitive traces.
- [ ] On each target OS check extraction, the actual Chrome policy, reload in place, protected login, popup/window behaviour, network restrictions and supplier access. Record the app revision, domain, extension version and pass/fail outcomes privately.

## Data handling and support

| Location | Data and lifetime |
| --- | --- |
| Hosted app and Vercel | Ordinary page, asset and protection requests and associated metadata such as IP, browser, time and requested path. The app does not upload codes, offers, prices, supplier login data or diagnostic reports. No analytics or remote error collector was added. Keep URLs free of search or account data. |
| Supplier portals | Chrome sends queries and normal authenticated traffic directly to the chosen portals. Product images load directly from allowed hosts. Portal URLs, images and pages may leave history or cache entries. Supplier cookies follow the site's own rules. |
| App tab | Form input, access observations and displayed results live in memory. Tab `sessionStorage` keeps an opaque batch reference in `ricambi.chrome.batch` for refresh. Recovery requires the original tab and origin. Closing the tab can lose the run. |
| Extension | `chrome.storage.session` retains the latest batch, including codes, supplier replies, prices, links, timings, state, and internal ownership/operation identifiers. The batch limit is 4 MiB. A new search replaces it. Clear results explicitly before switching accounts. Expiry is two hours from start, with cleanup on wake/alarm. Browser restart or extension reload loses session state. Opaque start identifiers used to reject duplicate starts can remain until session end. Optional site grants can persist separately. |
| Clipboard | **Copia informazioni diagnostiche** creates a local text summary on request. The employee decides whether to paste and send it. Clipboard history and manually sent messages follow the device and messaging service settings. |

Clearing results does not log the user out of supplier sites or remove browser history. The app cannot verify account identity. Never change accounts during a run. A separate browser profile avoids mixing sessions.

Ask the employee to use **Copia informazioni diagnostiche** even if a search could not start. If clipboard access fails, select the displayed report manually. Review the text and share it with the designated support contact by the agreed channel. Request only the report and a description of the action. Avoid raw logs, screenshots with prices, session exports or credentials. The report lists versions, browser family/major, OS family, time, window mode, aggregate counts and predefined issue categories. It uses the latest batch when available. Diagnostics split partial and complete tasks into separate counts. The screen lists complete and partial tasks separately. The concluded total also includes unsuccessful terminal outcomes. Recovery reflects observed state only.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| Vercel proposes Services or starts WXT | Recheck **Import single project**, root `./`, Next.js preset and root commands. Remove any nested install or extension build override. |
| Mode error or local controls visible | Stop distribution. Check environment scope, system variables and the deployed revision. Rebuild with the correct mode. |
| Access challenge repeats | Check the employee's protection access and the final stable URL. Reauthorise in the same profile. Keep protection enabled. |
| **Estensione non disponibile** | Check current work profile, extension enabled, permanent folder, exact ID and final origin. Reload the page or press **Riprova**. If an old local build has the same ID, use a separate profile. |
| **Versione non compatibile** | Check the protocol and the supported hosted extension versions. App and extension version numbers can differ. Use the update procedure if the installed connector is incompatible. A local-only connector can also appear absent on HTTPS. |
| Permission denied, login requested or site restricted | Enable the specific site, check Chrome policy, then sign in through the supplier and choose **Ricontrolla**. Complete any challenge manually. Stop if blocked. |
| Tecno Garden reports `TECNOGARDEN_LETTURA` | Record the installed extension version and verify the portal session. Open the extension service worker console in the pilot profile before testing Tecno Garden alone. Keep the supplier tab in the background. Report only the stage from the **[Tecno Garden] Verifica non riuscita** line, such as `catalogue_navigation_missing` or `catalogue_no_links`. No commands need to be pasted into Chrome. |
| Tecno Garden shows products on the portal but the app shows fewer offers | Compare **Codice Tecno Garden**, **Codici originali** and the product title. Check filter packs and single suggestions marked **Da verificare** before using them. A pack title alone cannot establish compatibility or a unit price. Keep the full code including any slash suffix. A reading error leaves the result unknown. |
| Granit missing prices or partial results | Leave the separate window visible and follow any resume prompt. Automatic continuation for missing prices requires 0.9.5. Open partial offers to check prices, article and sale unit on Granit. For a single code, inspect any retained tab. |
| Lost connection or interrupted search | Choose **Riconnetti ricerca** in the original tab before starting another run. Check accounts and close stale work tabs. Within 30 minutes from start use **Riprendi ricerca** for suspended work or **Riprova ricerca** for an eligible login failure. Start a new search for remaining gaps if recovery has expired. |
| Search takes too long or data exceeds memory | Cancel, inspect any work tabs left open and use a smaller set. Unverified or missing prices are never purchasing quotes. |

## Upgrades, rollback and removal

- **App only.** Compatible page, presentation and diagnostic formatting changes can ship through GitHub to the same protected production domain. Reload the app after deployment. Keep the extension installed.
- **Extension update.** Repackage for changes to the production origin, extension code, permissions, supplier readers, worker or embedded configuration. Changes to shared validation, message formats or limits require compatibility review of both builds. For a domain change, protect and verify the new origin first, then build with the new `PILOT_APP_ORIGIN`, update the installation and bookmark, and retire the old access once migrated. No tracked hostname edit is needed.
- **Update in place.** Finish or cancel searches and clear results. Keep the previous ZIP and a backup of the compiled folder. Extract the new archive into a staging directory. Verify version, key/ID and origin. Replace the entire contents of the original permanent folder, including assets, without nesting an extra folder. Keep the same path and Chrome registration. Press **Reload** in `chrome://extensions/`, then reload the app and check ID, version, permissions, connectivity and a comparison. Never replace files mid-search. Updates are manual.
- **Rollback.** Pause use. Restore the last tested protected **pilot** deployment on the same production domain or redeploy its reviewed Git commit with pilot mode. Verify protection and the API checks again. Restore its compatible, same-origin extension files in place and reload. Recheck both versions. If there is no safe prior pair, keep access closed and disable the connector until a reviewed fix passes. Do not promote a local build.
- **Revoke or uninstall.** Cancel and clear searches. In `chrome://extensions/` open **Details → Site access** to restrict or revoke supplier access. Verify that the app can no longer read the site. For full removal choose **Remove**, close leftover work tabs, log out of the portals and remove the extracted files. Revoke the employee's Vercel access separately.

Outstanding pilot observations include supplier page changes, variable loading times, Granit taking focus, account expiry and the effort of updating each workstation. There is no cross-device recovery or automatic extension distribution. Prioritise portal verification over speed.
