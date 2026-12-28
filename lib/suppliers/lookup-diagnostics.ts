import type {
  LookupDiagnostic,
  LookupDiagnosticCode,
  LookupPhaseTiming,
  SupplierResultStatus,
} from "./types";

export function defaultDiagnosticCode(status: SupplierResultStatus): LookupDiagnosticCode {
  switch (status) {
    case "success":
      return "search_results_confirmed";
    case "no_matches":
      return "search_no_matches_confirmed";
    case "login_required":
      return "session_expired";
    case "access_unverified":
      return "extension_access_unverified";
    case "timeout":
      return "lookup_timeout";
    case "access_blocked":
      return "access_block_detected";
    case "partial":
      return "product_extraction_partial";
    case "extraction_error":
      return "product_extraction_failed";
    case "navigation_error":
    case "configuration_error":
    case "agent_error":
      return "navigation_failed";
  }
}

export function makeLookupDiagnostics(
  status: SupplierResultStatus,
  phases: readonly LookupPhaseTiming[],
  observedCount?: number,
  code = defaultDiagnosticCode(status),
): LookupDiagnostic[] {
  return [{
    code,
    phase: phases.at(-1)?.name,
    ...(observedCount === undefined ? {} : { observedCount }),
  }];
}
