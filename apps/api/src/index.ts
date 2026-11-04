// raanny-api Worker (spec: docs/SPEC-D1.md). R0: health check and an empty cron handler.
export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  APP_URL: string;
}

const JSON_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  // API responses are never HTML, so nothing here may run or be framed (FR-R50).
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/api/healthz" && request.method === "GET") {
      return json({ ok: true, service: "raanny-api" });
    }
    return json({ error: "not_found" }, 404);
  },

  // FR-R60: R0 has no jobs yet. Later milestones add work here in small resumable pieces (FR-R61).
  async scheduled(controller: ScheduledController): Promise<void> {
    console.log(JSON.stringify({ cron: controller.cron, at: controller.scheduledTime, jobs: 0 }));
  },
} satisfies ExportedHandler<Env>;
