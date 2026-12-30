import { buildAppOrigins } from "./scripts/origins.mjs";
import { defineConfig } from "wxt";
import {
  TECNO_GARDEN_EXTENSION_PERMISSIONS,
  TECNO_GARDEN_HOST_MATCH,
} from "../lib/extension/tecnogarden-protocol";
import { GRANIT_HOST_MATCH } from "../lib/extension/granit-protocol";
import { ERREZETA_HOST_MATCH } from "../lib/suppliers/errezeta-site";
import { KRAMP_HOST_MATCH } from "../lib/suppliers/kramp-site";
import extensionConfig from "../lib/extension/config.json";

export default defineConfig({
  vite: ({ mode }) => ({
    define: { __RICAMBI_ORIGINS__: JSON.stringify(buildAppOrigins(mode, extensionConfig)) },
  }),
  manifest: ({ browser, mode }) => ({
    name: mode === "hosted" ? "Ricambi Chiari — Beta" : "Ricambi Chiari — Connessione locale",
    description: "Connette in modo sicuro Ricambi Chiari al browser Chrome locale.",
    permissions: browser === "chrome" && (mode === "pilot" || mode === "hosted") ? ["storage", "alarms"] : [],
    host_permissions: [],
    ...(browser === "chrome" ? { key: extensionConfig.publicKey } : {}),
    ...(browser === "chrome" && (mode === "pilot" || mode === "hosted")
      ? {
          optional_permissions: [...TECNO_GARDEN_EXTENSION_PERMISSIONS],
          optional_host_permissions: [TECNO_GARDEN_HOST_MATCH, GRANIT_HOST_MATCH, ERREZETA_HOST_MATCH, KRAMP_HOST_MATCH],
          externally_connectable: {
            matches: buildAppOrigins(mode, extensionConfig).map((origin) => `${origin}/*`),
            accepts_tls_channel_id: false,
          },
        }
      : {}),
  }),
});
