import { expect, test, type Page } from "@playwright/test";

// #ux-all (KOOL 11 พ.ย. 2569, rrevx docs/cowork/ux-all-platforms.md): the central criteria 1–3 on every page at every
// size. 1 = no sideways scroll of the whole page · 2 = every tap target ≥ 44 × 44 px on a touch screen ·
// 3 = every field ≥ 16 px (iOS does not zoom) · 4 (part) = no button/link squeezed narrower than its own text
// (a min-width in a flex row did that to the menu on 11 Nov). Tables and the menu bar may scroll inside themselves.

const PARTNER = "ui-preview-session-token-0123456789abcdef"; // KRUA: verified, paid and priced pay runs
const STAFF = "ui-staff-session-token-0123456789abcdef00";
const JURISTIC = "ui-juristic-session-token-0123456789abcd"; // SHOP: company papers waiting in the review queue
const NEWUSER = "ui-newuser-session-token-0123456789abcdef"; // signed in, not a partner yet
const REJECTED = "ui-rejected-session-token-0123456789abcd"; // verification and bank account sent back with reasons

const CONSENT = "/oauth/authorize?" + new URLSearchParams({
  response_type: "code", client_id: "mcpc_e2eclaude0000000000", redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", state: "e2e", scope: "read",
  resource: "https://raanny.bisedd.com/mcp",
});

const PAGES: [path: string, session: string | null][] = [
  ["/", null], ["/login", null], ["/privacy", null], ["/p/KRUA", null], ["/p/KRUA/ep3", null],
  ["/app", PARTNER], ["/app/programs", PARTNER], ["/app/links", PARTNER], ["/app/stats", PARTNER],
  ["/app/customers", PARTNER], ["/app/earnings", PARTNER], ["/app/kit", PARTNER], ["/app/guide", PARTNER],
  ["/app/verify", PARTNER], ["/app/profile", PARTNER],
  ["/admin", STAFF], ["/admin/review", STAFF], ["/admin/payouts", STAFF], ["/admin/partners", STAFF],
  ["/admin/kit", STAFF], ["/admin/settings", STAFF], ["/admin/report", STAFF], ["/admin/programs", STAFF],
  ["/admin/conversions", STAFF],
  // the states the first seed did not have (e2e/seed-states.sql)
  ["/app", JURISTIC], ["/app/verify", JURISTIC], ["/app/earnings", JURISTIC], ["/app/profile", JURISTIC],
  ["/app", NEWUSER],
  ["/app/verify", REJECTED], ["/app", REJECTED],
  ["/no-such-page", null], // the 404 page (answers 404, checked like any page)
  [CONSENT, PARTNER], // #mcp-all-raanny: "เชื่อมต่อ Claude กับ Raanny"
  [CONSENT, STAFF], [CONSENT, NEWUSER], // #mcp-raanny-connect-blocked: a staff session got a server error (7 Dec)
];
const WHO = new Map([[null, "guest"], [PARTNER, "partner"], [STAFF, "staff"], [JURISTIC, "juristic pending"], [NEWUSER, "not a partner"], [REJECTED, "rejected"]]);

const SIZES: { name: string; width: number; height: number; touch: boolean }[] = [
  { name: "phone-360", width: 360, height: 800, touch: true },
  { name: "phone-384", width: 384, height: 830, touch: true },
  { name: "phone-390", width: 390, height: 844, touch: true },
  { name: "tablet-768", width: 768, height: 1024, touch: true },
  { name: "tablet-1024", width: 1024, height: 768, touch: true },
  { name: "desktop-1280", width: 1280, height: 800, touch: false },
  { name: "desktop-1920", width: 1920, height: 1080, touch: false },
];

type Report = { scrollWidth: number; width: number; small: string[]; smallFields: string[]; squeezed: string[] };

/** Runs in the page: what breaks criteria 1–3. */
function measure(minTap: number): Report {
  const visible = (e: Element) => {
    const r = e.getBoundingClientRect();
    const s = getComputedStyle(e);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
  };
  const name = (e: Element) => `${e.tagName.toLowerCase()} "${((e as HTMLElement).innerText || (e as HTMLInputElement).value || e.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 30)}"`;
  // a checkbox counts with the label around it
  const box = (e: Element) => {
    const r = e.getBoundingClientRect();
    const label = e.closest("label");
    const input = e as HTMLInputElement;
    if (label && (input.type === "checkbox" || input.type === "radio")) {
      const l = label.getBoundingClientRect();
      return { w: Math.max(r.width, l.width), h: Math.max(r.height, l.height) };
    }
    return { w: r.width, h: r.height };
  };
  const taps = [...document.querySelectorAll("a, button, [role=button], summary, select, textarea, input:not([type=hidden])")].filter(visible);
  const small = minTap
    ? taps.filter((e) => { const b = box(e); return Math.min(b.w, b.h) < minTap - 0.5; }).map((e) => { const b = box(e); return `${name(e)} ${Math.round(b.w)}×${Math.round(b.h)}`; })
    : [];
  const fields = [...document.querySelectorAll("select, textarea, input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file])")].filter(visible);
  const smallFields = fields.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16).map(name);
  // a block/flex box (not an inline link) whose own text is wider than it: the text spills over its neighbours
  const squeezed = [...document.querySelectorAll("a, button, summary, label")].filter(visible)
    .filter((e) => getComputedStyle(e).display !== "inline" && e.scrollWidth > e.clientWidth + 1)
    .map((e) => `${name(e)} ${e.clientWidth} < ${e.scrollWidth}`);
  return { scrollWidth: document.documentElement.scrollWidth, width: document.documentElement.clientWidth, small, smallFields, squeezed };
}

async function open(page: Page, path: string) {
  const res = await page.goto(path, { waitUntil: "networkidle" });
  const want = path.startsWith("/no-such-") ? 404 : 200;
  expect(res?.status(), `${path} answers ${want}`).toBe(want);
  expect(new URL(page.url()).pathname, `${path} is not redirected (session works)`).toBe(path.split("?")[0]);
}

for (const size of SIZES) {
  test.describe(`responsive ${size.name}`, () => {
    test.use({ viewport: { width: size.width, height: size.height }, hasTouch: size.touch, isMobile: size.width < 800 });
    for (const [path, session] of PAGES) {
      test(`${path.split("?")[0]} (${WHO.get(session)}) — #ux-all criteria 1–4`, async ({ page, context }) => {
        if (session) {
          await context.addCookies([{ name: "__Host-raanny_session", value: session, domain: "127.0.0.1", path: "/", secure: true, httpOnly: true, sameSite: "Lax" }]);
        }
        await open(page, path);
        const r = await page.evaluate(measure, size.touch ? 44 : 0);
        expect.soft(r.scrollWidth, `criterion 1: no sideways scroll (${r.scrollWidth} > ${r.width})`).toBeLessThanOrEqual(r.width + 1);
        expect.soft(r.small, "criterion 2: tap targets ≥ 44 px on touch").toEqual([]);
        expect.soft(r.smallFields, "criterion 3: fields ≥ 16 px").toEqual([]);
        expect.soft(r.squeezed, "criterion 4: no button/link narrower than its text").toEqual([]);
      });
    }
  });
}

// #mcp-raanny-connect-blocked (7 Dec 2569): KOOL's staff sign-in replaced Kelvin's partner session and the consent
// page threw. It must answer 200 and offer the partner sign-in that comes back to the same consent URL.
test("consent page with a staff session asks for the partner sign-in", async ({ page, context }) => {
  await context.addCookies([{ name: "__Host-raanny_session", value: STAFF, domain: "127.0.0.1", path: "/", secure: true, httpOnly: true, sameSite: "Lax" }]);
  const res = await page.goto(CONSENT, { waitUntil: "networkidle" });
  expect(res?.status()).toBe(200);
  await expect(page.getByRole("heading", { name: "ตอนนี้เข้าสู่ระบบแบบเจ้าหน้าที่" })).toBeVisible();
  const href = await page.getByRole("link", { name: "เข้าสู่ระบบแบบพาร์ทเนอร์" }).getAttribute("href");
  const start = new URL(href ?? "", "https://x.test");
  expect(start.pathname).toBe("/auth/google/start");
  expect(start.searchParams.get("staff")).toBeNull();
  expect(start.searchParams.get("next")).toBe(CONSENT);
  await expect(page.getByRole("button", { name: "อนุญาต" })).toHaveCount(0);
});

// #mcp-raanny-connect-blocked (7 Dec 2569, 12:03): "ลิงก์เชื่อมต่อไม่ถูกต้อง" said nothing about which check failed
// (it was a client claude.ai remembered from before; removing and adding the connector fixed it).
test("consent page names the failed check: unknown client · redirect_uri not registered", async ({ page, context }) => {
  await context.addCookies([{ name: "__Host-raanny_session", value: PARTNER, domain: "127.0.0.1", path: "/", secure: true, httpOnly: true, sameSite: "Lax" }]);
  const unknown = CONSENT.replace("mcpc_e2eclaude0000000000", "mcpc_notregistered00000");
  expect((await page.goto(unknown, { waitUntil: "networkidle" }))?.status()).toBe(200);
  await expect(page.getByTestId("consent-problem")).toContainText("unknown_client");
  await expect(page.getByTestId("consent-problem")).toContainText("mcpc_notregistered00000");
  const com = CONSENT.replace(encodeURIComponent("https://claude.ai/"), encodeURIComponent("https://claude.com/"));
  expect(com).not.toBe(CONSENT);
  expect((await page.goto(com, { waitUntil: "networkidle" }))?.status()).toBe(200);
  await expect(page.getByTestId("consent-problem")).toContainText("redirect_mismatch");
  await expect(page.getByTestId("consent-problem")).toContainText("https://claude.ai/api/mcp/auth_callback");
  await expect(page.getByRole("button", { name: "อนุญาต", exact: true })).toHaveCount(0);
});
