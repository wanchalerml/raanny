import { defineConfig } from "@playwright/test";

// #ux-all (KOOL 11 พ.ย. 2569): e2e/responsive.spec.ts against the real Workers bundle (`pnpm build:cf` first) served
// by `wrangler dev` with a local D1 of its own (.wrangler/e2e), migrated and seeded from e2e/seed.sql.
const PORT = 8798;
const PERSIST = "--persist-to .wrangler/e2e";

export default defineConfig({
  testDir: "e2e",
  timeout: 120_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { baseURL: `http://127.0.0.1:${PORT}`, locale: "th-TH", trace: "off" },
  webServer: {
    command: [
      `wrangler d1 migrations apply raanny --local ${PERSIST}`,
      `wrangler d1 execute raanny --local ${PERSIST} --file e2e/seed.sql`,
      `wrangler d1 execute raanny --local ${PERSIST} --file e2e/seed-states.sql`,
      `wrangler dev --port ${PORT} --ip 127.0.0.1 ${PERSIST} --var RAANNY_CLICK_SALT:e2e-only-salt`,
    ].join(" && "),
    url: `http://127.0.0.1:${PORT}/healthz`,
    timeout: 180_000,
    reuseExistingServer: !process.env.CI,
    stdout: "ignore",
    stderr: "pipe",
  },
});
