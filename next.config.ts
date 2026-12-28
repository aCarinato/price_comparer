import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  images: {
    remotePatterns: [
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
