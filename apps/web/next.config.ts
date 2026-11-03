import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // FR-R50: security headers that do not depend on a per-request nonce. The CSP itself is set in src/proxy.ts.
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
