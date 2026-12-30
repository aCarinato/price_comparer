import type { NextConfig } from "next";
import { pilotMode, validateAppMode } from "./lib/app-mode";
import extensionConfig from "./lib/extension/config.json";

validateAppMode();
if (pilotMode && extensionConfig.pilotBatchLimit !== 10) {
  throw new Error("Hosted release requires the ten-code pilot limit.");
}

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    unoptimized: pilotMode,
    remotePatterns: pilotMode ? [] : [
      { protocol: "https", hostname: "www.tecnogarden.com" },
      { protocol: "https", hostname: "tecnogarden.com" },
      { protocol: "https", hostname: "errezetagarden.com" },
      { protocol: "https", hostname: "www.errezetagarden.com" },
      { protocol: "https", hostname: "www.granit-parts.it" },
      { protocol: "https", hostname: "images.kramp.com" },
    ],
  },
};

export default nextConfig;
