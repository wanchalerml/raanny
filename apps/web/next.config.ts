import { initOpenNextCloudflareForDev } from "@opennextjs/cloudflare";
import type { NextConfig } from "next";

// `next dev` gets the D1/R2 bindings from wrangler.jsonc (local state in .wrangler/).
initOpenNextCloudflareForDev();

const nextConfig: NextConfig = {
  // FR-R50: security headers that do not depend on a per-request nonce. The CSP itself is set in src/proxy.ts.
  poweredByHeader: false,
  // workspace packages ship TypeScript source
  transpilePackages: ["@raanny/db"],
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
