import { defineConfig } from "wxt";
import {
  TECNO_GARDEN_EXTENSION_PERMISSIONS,
  TECNO_GARDEN_HOST_MATCH,
} from "../lib/extension/tecnogarden-protocol";
import extensionConfig from "../lib/extension/config.json";

export default defineConfig({
  manifest: ({ browser, mode }) => ({
    name: "Ricambi Chiari — Connessione locale",
    description: "Connette in modo sicuro Ricambi Chiari al browser Chrome locale.",
    permissions: [],
    host_permissions: [],
    ...(browser === "chrome" ? { key: extensionConfig.publicKey } : {}),
    ...(browser === "chrome" && mode === "pilot"
      ? {
          optional_permissions: [...TECNO_GARDEN_EXTENSION_PERMISSIONS],
          optional_host_permissions: [TECNO_GARDEN_HOST_MATCH],
          externally_connectable: {
            matches: extensionConfig.allowedAppOrigins.map((origin) => `${origin}/*`),
            accepts_tls_channel_id: false,
          },
        }
      : {}),
  }),
});
