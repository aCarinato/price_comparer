import { getSupplierAdapter } from "../lib/suppliers";
import type { SupplierId, SupplierResultStatus } from "../lib/suppliers/types";

interface PositiveCase {
  supplier: SupplierId;
  query: string;
  minOffers: number;
}

interface EmptyCase {
  supplier: SupplierId;
  query: string;
  expectedStatus: "no_matches";
}

type RegressionCase = PositiveCase | EmptyCase;

// Baselines confirmed manually on 31 October 2026. They contain no prices,
// availability, account data, or page snapshots and may be updated only after
// checking a legitimate catalogue change directly on the supplier portal.
const CASES: RegressionCase[] = [
  { supplier: "tecnogarden", query: "698369", minOffers: 3 },
  { supplier: "tecnogarden", query: "35061504", minOffers: 2 },
  { supplier: "errezeta", query: "698369", minOffers: 2 },
  { supplier: "errezeta", query: "35061504", minOffers: 1 },
  { supplier: "kramp", query: "698369", minOffers: 3 },
  { supplier: "kramp", query: "35061504", minOffers: 2 },
  { supplier: "kramp", query: "M154061", expectedStatus: "no_matches" },
];

async function main(): Promise<void> {
  const requestedSuppliers = new Set(process.argv.slice(2));
  const cases = requestedSuppliers.size === 0
    ? CASES
    : CASES.filter((item) => requestedSuppliers.has(item.supplier));

  if (cases.length === 0) {
    console.error("Nessun caso selezionato. Usa: tecnogarden, errezeta oppure kramp.");
    process.exitCode = 1;
    return;
  }

  let failures = 0;
  console.log(`Regressione live: ${cases.length} ricerche sequenziali e di sola lettura.`);

  for (const item of cases) {
    const result = await getSupplierAdapter(item.supplier, { method: "deterministic" })
      .lookup(item.query, { timeoutMs: 60_000 });
    const diagnostics = result.diagnostics?.map((entry) => entry.code).join(",") || "nessuna";
    const acceptedStatus: SupplierResultStatus[] = ["success", "partial"];
    const passed = "minOffers" in item
      ? acceptedStatus.includes(result.status) && result.offers.length >= item.minOffers
      : result.status === item.expectedStatus && result.offers.length === 0;

    if (!passed) failures += 1;
    const expectation = "minOffers" in item
      ? `almeno ${item.minOffers} offerte`
      : "nessun risultato confermato";
    console.log(
      `${passed ? "OK" : "ERRORE"} ${item.supplier} ${item.query}: ` +
      `${result.status}, ${result.offers.length} offerte, ` +
      `${Math.round((result.run?.durationMs ?? 0) / 100) / 10}s; ` +
      `atteso ${expectation}; diagnostica ${diagnostics}`,
    );
  }

  if (failures > 0) {
    console.error(`Regressione live non superata: ${failures} casi da verificare.`);
    process.exitCode = 1;
  } else {
    console.log("Regressione live superata.");
  }
}

void main().catch((error: unknown) => {
  console.error("Regressione live interrotta da un errore non gestito.");
  if (error instanceof Error && error.name) console.error(`Tipo: ${error.name}`);
  process.exitCode = 1;
});
