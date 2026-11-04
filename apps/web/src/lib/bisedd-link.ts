// IC-01: link from a Raanny landing page to Bisedd. Bisedd keeps the code itself (cookie on app.bisedd.com);
// Raanny passes it only in the URL and never touches Bisedd's cookies (FR-R17, FR-R52).
export const BISEDD_APP = "https://app.bisedd.com";

export function biseddSignupUrl(input: { code: string; clickId: string | null; platform: string | null; slug: string | null }): string {
  const url = new URL("/login", BISEDD_APP);
  url.searchParams.set("ref", input.code);
  if (input.clickId) url.searchParams.set("rclk", input.clickId);
  url.searchParams.set("utm_source", "raanny");
  url.searchParams.set("utm_medium", input.platform ?? "direct");
  if (input.slug) url.searchParams.set("utm_campaign", input.slug);
  return url.toString();
}
