import { describe, expect, it } from "vitest";
import worker from "../src/index";

describe("raanny-api", () => {
  it("answers the health check as JSON that cannot run in a browser", async () => {
    const res = await worker.fetch(new Request("https://raanny.bisedd.com/api/healthz"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "raanny-api" });
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("returns 404 JSON for anything else", async () => {
    const res = await worker.fetch(new Request("https://raanny.bisedd.com/api/nope", { method: "POST" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("FR-R60 cron runs without touching anything in R0", async () => {
    await expect(
      worker.scheduled({ cron: "*/5 * * * *", scheduledTime: 0, noRetry() {} } as ScheduledController),
    ).resolves.toBeUndefined();
  });
});
