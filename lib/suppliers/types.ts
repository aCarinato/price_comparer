export type SupplierId = "tecnogarden" | "errezeta" | "kramp";
export type ResultSupplierId = SupplierId | "granit";
export type LookupMethod = "deterministic" | "agent";
export type AgentModel = "gpt-6.1-terra" | "gpt-6-astra";

export type OfferClassification = "original" | "aftermarket" | "unknown";
export type MatchKind =
  | "exact_reference"
  | "supplier_declared_compatibility"
  | "uncertain";
export type VatTreatment = "included" | "excluded" | "unknown";
export type PriceBasis = "pack" | "piece" | "unknown";

export interface Money {
  /** Integer cents. Omitted when the displayed amount cannot be parsed safely. */
  minorUnits?: number;
  currency: "EUR";
  displayed: string;
}

export interface Offer {
  supplier: ResultSupplierId;
  supplierName: string;
  supplierArticleCode: string;
  manufacturerReferences: string[];
  description: string;
  productBrand?: string;
  classification: OfferClassification;
  classificationLabel: string;
  matchKind: MatchKind;
  listPrice?: Money;
  customerPrice?: Money;
  promotion?: true;
  vatTreatment: VatTreatment;
  vatLabel: string;
  packQuantity?: number;
  priceBasis: PriceBasis;
  priceBasisLabel: string;
  availabilityText?: string;
  /** Optional supplier-hosted product image. It is informational and never used for matching. */
  imageUrl?: string;
  productUrl: string;
  retrievedAt: string;
  incompleteFields: string[];
  rawLabels: Record<string, string>;
}

export type SupplierResultStatus =
  | "success"
  | "no_matches"
  | "login_required"
  | "access_unverified"
  | "timeout"
  | "access_blocked"
  | "navigation_error"
  | "extraction_error"
  | "configuration_error"
  | "agent_error"
  | "partial";

export interface LookupRunMetadata {
  method: LookupMethod | "chrome_extension";
  model?: AgentModel;
  durationMs: number;
  phases?: LookupPhaseTiming[];
  apiCalls?: number;
  inputTokens?: number;
  outputTokens?: number;
}

export type LookupDiagnosticCode =
  | "auth_state_missing"
  | "session_expired"
  | "extension_login_required"
  | "extension_login_form"
  | "extension_login_link"
  | "extension_http_401"
  | "access_block_detected"
  | "search_results_confirmed"
  | "search_no_matches_confirmed"
  | "search_structure_unrecognized"
  | "product_filter_no_relevant_offers"
  | "product_extraction_partial"
  | "product_extraction_failed"
  | "browser_unavailable"
  | "unexpected_lookup_error"
  | "extension_unavailable"
  | "extension_invalid_reply"
  | "extension_permission_denied"
  | "extension_access_unverified"
  | "extension_tab_closed"
  | "extension_tab_released"
  | "navigation_failed"
  | "lookup_timeout";

/** Safe structured diagnostics: never include URLs, page text, credentials, cookies, or prices. */
export interface LookupDiagnostic {
  code: LookupDiagnosticCode;
  phase?: LookupPhaseName;
  observedCount?: number;
}

export type LookupPhaseName =
  | "browser_startup"
  | "session_check"
  | "search_navigation"
  | "agent_navigation"
  | "product_extraction";

export interface LookupPhaseTiming {
  name: LookupPhaseName;
  durationMs: number;
  itemCount?: number;
}

export interface SupplierLookupResult {
  supplier: SupplierId;
  supplierName: string;
  query: string;
  status: SupplierResultStatus;
  offers: Offer[];
  message?: string;
  diagnostics?: LookupDiagnostic[];
  retrievedAt: string;
  run?: LookupRunMetadata;
}

export type DisplaySupplierLookupResult = Omit<SupplierLookupResult, "supplier"> & {
  supplier: ResultSupplierId;
};

export interface LookupOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface SupplierAdapter {
  readonly id: SupplierId;
  readonly name: string;
  lookup(partNumber: string, options?: LookupOptions): Promise<SupplierLookupResult>;
}

export interface AgentSupplierAdapter extends SupplierAdapter {
  readonly method: "agent";
  readonly model: AgentModel;
}

export interface SearchResponse {
  query: string;
  results: DisplaySupplierLookupResult[];
  startedAt: string;
  completedAt: string;
}

export type BatchSearchStatus =
  | "running"
  | "cancelling"
  | "completed"
  | "cancelled"
  | "error";

export interface BatchSearchJob {
  id: string;
  status: BatchSearchStatus;
  partNumbers: string[];
  suppliers: SupplierId[];
  completedCount: number;
  totalCount: number;
  currentPartNumber?: string;
  responses: SearchResponse[];
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
  message?: string;
}
