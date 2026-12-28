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

export function tecnoGardenFilterRequestMatchesQuery(
  postData: string | null,
  expectedQuery: string,
): boolean {
  if (!postData) return false;
  const request = new URLSearchParams(postData);
  const filters = request.get("_filters");
  if (!filters) return false;
  return new URLSearchParams(filters).get("fulltextdata")?.trim() === expectedQuery.trim();
}

export function classifyErrezetaSearchEvidence(input: {
  expectedQuery: string;
  currentQuery: string | null;
  resultCount: number;
  noResultsText?: string;
}): SearchEvidence {
  if (input.currentQuery?.trim() !== input.expectedQuery.trim()) return "unrecognized";
  if (input.resultCount > 0) return "results";
  return /\b(nessun|nessuno|non (?:abbiamo )?trovat|0 prodotti)\b/i.test(input.noResultsText ?? "")
    ? "no_matches"
    : "unrecognized";
}
