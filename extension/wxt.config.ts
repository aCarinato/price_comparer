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
  manifest: ({ browser, mode }) => ({
    name: "Ricambi Chiari — Connessione locale",
    description: "Connette in modo sicuro Ricambi Chiari al browser Chrome locale.",
    permissions: browser === "chrome" && mode === "pilot" ? ["storage", "alarms"] : [],
    host_permissions: [],
    ...(browser === "chrome" ? { key: extensionConfig.publicKey } : {}),
    ...(browser === "chrome" && mode === "pilot"
      ? {
          optional_permissions: [...TECNO_GARDEN_EXTENSION_PERMISSIONS],
          optional_host_permissions: [TECNO_GARDEN_HOST_MATCH, GRANIT_HOST_MATCH, ERREZETA_HOST_MATCH, KRAMP_HOST_MATCH],
          externally_connectable: {
            matches: extensionConfig.allowedAppOrigins.map((origin) => `${origin}/*`),
            accepts_tls_channel_id: false,
          },
        }
      : {}),
  }),
});
