export type SearchEvidence = "results" | "no_matches" | "unrecognized";

export function classifyTecnoGardenSearchEvidence(input: {
  expectedQuery: string;
  displayedQuery: string;
  requestMatchedQuery: boolean;
  resultCount: number;
  noResultsText?: string;
}): SearchEvidence {
  if (!input.requestMatchedQuery) return "unrecognized";
  if (
    input.displayedQuery.trim() &&
    input.displayedQuery.trim() !== input.expectedQuery.trim()
  ) return "unrecognized";
  if (input.resultCount > 0) return "results";
  return /^Nessun Risultato per la ricerca indicata\.?$/i.test(input.noResultsText?.trim() ?? "")
    ? "no_matches"
    : "unrecognized";
}

export function tecnoGardenFilterValuesMatchQuery(
  filters: readonly unknown[],
  expectedQuery: string,
): boolean {
  const value = filters[0];
  if (filters.length !== 1 || typeof value !== "string" || value.length > 4096) return false;
  const codes = new URLSearchParams(value).getAll("fulltextdata");
  return codes.length === 1 && codes[0]?.trim() === expectedQuery.trim();
}

export function tecnoGardenFilterRequestMatchesQuery(
  postData: string | null,
  expectedQuery: string,
): boolean {
  if (!postData) return false;
  return tecnoGardenFilterValuesMatchQuery(new URLSearchParams(postData).getAll("_filters"), expectedQuery);
}

export function classifyErrezetaSearchEvidence(input: {
  expectedQuery: string;
  currentQuery: string | null;
  resultCount: number;
  noResultsText?: string;
}): SearchEvidence {
  if (input.currentQuery?.trim() !== input.expectedQuery.trim()) return "unrecognized";
  if (input.resultCount > 0) return "results";
  return /\b(?:nessun[oa]?|0|non abbiamo trovato(?: alcun[oi]?)?|non ci sono)\s+(?:prodott[oi]|articol[oi]|risultat[oi])\b/i.test(input.noResultsText ?? "")
    ? "no_matches"
    : "unrecognized";
}
