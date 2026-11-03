// Raanny pages are rendered per request (CSP nonce, FR-R50), so no incremental cache is configured.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({});
