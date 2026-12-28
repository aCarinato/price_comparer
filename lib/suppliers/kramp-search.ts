const RESULTS = String.raw`(?:(\d{1,9})\s+)?risultat[oi] di ricerca per\s*:?\s*`;
const EMPTY = String.raw`((?:purtroppo[!,.:]?\s+)?non abbiamo trovato risultati per la ricerca\s*:?\s*|nessuna corrispondenza esatta trovata per\s*:?\s*)`;

export function krampSearchOutcomePattern(query: string): RegExp {
  const code = query.replace(/\s+/gu, " ").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Match the entire displayed reference, including its punctuation and suffix.
  const reference = `(?:${code}|["“„«']${code}["”»'](?:[.!?])?)`;
  return new RegExp(`^(?:${RESULTS}|${EMPTY})${reference}$`, "iu");
}

export function krampSearchHeadingEvidence(
  heading: string,
  query: string,
): { outcome: "results" | "no_matches"; count?: number } | undefined {
  const match = krampSearchOutcomePattern(query).exec(heading.replace(/\s+/gu, " ").trim());
  if (!match) return undefined;
  const count = match[1] === undefined ? undefined : Number(match[1]);
  if (match[2] || count === 0) return { outcome: "no_matches", count: 0 };
  return { outcome: "results", count };
}

export function classifyKrampSearchHeading(heading: string, query: string): "results" | "no_matches" | undefined {
  return krampSearchHeadingEvidence(heading, query)?.outcome;
}
