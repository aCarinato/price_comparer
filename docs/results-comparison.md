# Purchasing comparison · Step 11 · web app 0.10.0

## Reading an order enquiry

The Italian [employee guide](viasanti-guida-rapida.md) describes the controls. For multiple codes, read a row across the selected suppliers. Columns follow the supplier catalogue order even when searches finish out of order. Open the code to compare visible offers. A supplier cell opens only that supplier’s offers, warnings and recovery controls, even when the search failed or returned no offers. Select another cell to switch suppliers, the code or **Torna al confronto** to compare, and **Chiudi** or the active cell to close. A single code opens directly. On narrow screens each cell has its own supplier name.

The supplier filter also limits messages in the comparison. Clear it to see other suppliers’ recovery controls. Stock and price filters and sorting preserve the selected cell. **Dettagli tecnici** at the bottom of the panel contains the full messages, timings and diagnostics for the suppliers in view. Granit’s alternate code stays visible beside the partial result warning and its offers remain suggestions.

**Confronto** lists exact article codes first and supplier-declared compatible articles next in one table. **Fornitore** uses the same order within each supplier. The **Tipo** column shows product classification independently of **Corrispondenza**. Suggestions start folded when stronger matches are visible. When only suggestions are visible, their section starts open. An uncertain product remains unverified even if it is available or described as original.

Select an offer row or use its **Mostra dettagli** button to inspect the full description, supplier wording and commercial details inline. Several rows can stay open together. Copying a code or opening a product link leaves the row as it was. Sorting and polling preserve expanded offers that remain in the table.

Every group uses the supplied `matchKind`. Classification independently uses `classification`. A Kramp alternative reference, a product title at Errezeta, a Granit substitution or a similar image cannot upgrade an uncertain match here. The original codes and suffixes remain visible in the commercial details. The local agent, Playwright and Chrome views use the same presentation.

## How to read the matrix

Selection runs within each code and supplier on the currently filtered offers, independently of the detailed sort order.

| Priority | Relationship | Customer price | Availability |
| --- | --- | --- | --- |
| 1 | Exact | Valid | Available |
| 2 | Exact | Valid | Other or unknown |
| 3 | Exact | Missing or unsafe | Any |
| 4 | Declared compatible | Valid | Available |
| 5 | Declared compatible | Valid | Other or unknown |
| 6 | Declared compatible | Missing or unsafe | Any |
| 7 | Suggestions only | Count only | Inspect each offer |
| 8 | No visible offer | Search status or filter explanation | No stock inference |

An exact article stays first even if unavailable. When a compatible article is available it can appear on the second line. Additional counts exclude the displayed items. For `698369` the example shows Tecno Garden's exact 4,06 € and compatible 1,60 € separately. The six-pack `4216` stays a suggestion at its reported 20,64 €. Kramp's promotional 3,45 € exact match has unverified type.

Ties keep the supplier order unless the entire tier shares a supplier and article code, the same brand field, a known and equal classification, VAT treatment, price basis and positive package quantity, matching stock category, valid euro prices and no incomplete fields. Only in that case can a lower customer price break a tie. The current supplier parsers often report unknown price basis, so source order is common. There are no best-price labels, inferred original parts, computed discounts, VAT conversions or package divisions.

## Price and stock evidence

Prices use Italian euro formatting and integer cents. Explicit zero remains valid. Only safe, non-negative integer euro cents qualify for numeric sorting and **Solo con prezzo**. A list or gross price is never substituted. Unsortable money retains its source text and a verification warning. An absent amount reads **Prezzo non rilevato**. In particular, stock marked **Da richiedere** alone cannot establish that the price is by quotation.

There is a separate edge case for grouped amounts without decimals. For example, the shared parser can produce 100 cents for `1.250 €`. The app detects a whole-euro grouping that conflicts with a value under 1,000 euros, displays the supplier label and excludes that number from ranking. It never guesses a replacement value. The shared parser and received result remain unchanged.

Stock uses the whole label after case, spacing and terminal punctuation cleanup. Explicit negatives including **Non disponibile**, **Temporaneamente non disponibile**, **Non più fornibile** and **Esaurito** take precedence. **Da richiedere** and **Su richiesta** mean on request. **In arrivo** can include the warehouse and a numeric expected date. **Disponibile**, **Disponibile a magazzino**, **Fornibile da subito - a magazzino** and a positive stock count such as Tecno Garden’s **Disponibilità: 12** indicate availability. Missing, unfamiliar or contradictory wording and **Disponibilità limitata** stay unverified.

Kramp’s **Disponibile a magazzino Ordina prima delle 17:00 1 il 05/01** qualifies for **Solo disponibili**, representative selection and relevance ordering because of the explicit warehouse statement. The time is an order cutoff. The app preserves the trailing `1 il DD/MM` in the details without promising delivery, inferring a year or estimating stock quantity. Incomplete dates, impossible day/month combinations and extra qualifiers leave the result unverified.

Open the article to check the full supplier wording, price basis, VAT label, package quantity when provided, original and alternative references, brand, retrieval time and missing fields. Use the external arrow to verify the article. If no Granit product link exists, the arrow opens the supplier search.

## Filters, sorting and task counts

The toolbar intersects supplier, stock, type, match and customer-price filters. **Rilevanza** orders each match group by available, incoming, unknown or on request, then unavailable. Price sorts keep the groups separate, with unpriced or unsafe amounts last in either direction. A price sort compares reported numbers only. The first result can have a different quantity, VAT basis or type from the second. **Azzera filtri** restores all offers and relevance. A new search resets the view. These controls store no codes or prices, issue no searches and trigger no access checks.

The progress counter uses all original tasks. A completed task with partial results counts once as partial. Concluded work includes errors, interventions, cancellations, interruptions and unsaved results. Running, pending and suspended work is excluded. Fourteen complete, four partial and two failed searches give 20 concluded. A confirmed empty response is distinct from a failed lookup or an empty filter. Recovery deadlines, manual confirmation, authentication, cancellation, retry eligibility and cleanup notices still come from the existing batch flow.

## Granit investigation and remaining limits

Both fresh and restored Chrome batches validate the reply and use `readTaskReply`, `granitSearchResponse` and `parseGranitProduct`. The net field is `customerPriceLabel`. The gross field is `listPriceLabel`. A partial response can contain priced and unpriced articles simultaneously. No app-side path was found that removes a supplied valid net price on restore or replaces it with the list price. The former price placeholder could be mistaken for an unavailable product.

The supplier may load net prices late or use a label the extension cannot safely capture. The existing extension waits for expected commercial fields and only passes recognised prices. The observed nine offers for `698369` were not accompanied by the original payload, so the exact cause remains unverified. The connector's warning counts only **expected** missing net prices. In the nine-item fixture, three articles explicitly say **Non più fornibile**, leaving six expected missing prices. Always check the portal before ordering. Changes to Granit capture, waiting, focus or recovery and Tecno Garden catalogue verification require separate connector work.

## Review and rollout

Use the [pilot procedure](viasanti-pilot-deployment.md) for the offline rehearsal and deployment controls. Publish only the reviewed web changes via GitHub and Vercel, keep the same protected production origin and pilot mode, finish active searches and refresh the webpage. Application and extension versions are reported independently. There are no new protocol fields, permissions, storage migrations or connector installation steps.

Before using real orders, test in the authorised work profile.

1. Check connection, supplier access, diagnostics and the separate-window default. Confirm the displayed app version is 0.10.0 and protocol is 1.
2. Run `698369` alone, compare price, VAT, package and availability with the supplier sites, and check links, copy and promotion labels.
3. Run `698369`, `35061504`, `182004340/1`, `182004340/10` and `35061508` together. Check the suffixes, the warning on suggestions, and supplier errors. Prices and counts can differ from the synthetic examples.
4. Switch grouping, sort, filter, clear filters and open several rows. Verify that progress is unchanged and no searches repeat. Test the office display at its normal zoom and check keyboard access.
5. On a supervised test, refresh and check restored prices and warnings. If recovery is offered, verify the account and follow the displayed confirmation. Test cancellation, then clear results before changing accounts.

No live supplier credentials, production deployment or real ordering are needed for the automated tests.
