// FR-R15: share through each platform's own share URL — no third-party scripts on our pages (FR-R50).
export function shareUrls(link: string, text: string) {
  const u = encodeURIComponent(link);
  const t = encodeURIComponent(text);
  return {
    line: `https://social-plugins.line.me/lineit/share?url=${u}`,
    facebook: `https://www.facebook.com/sharer/sharer.php?u=${u}`,
    x: `https://twitter.com/intent/tweet?url=${u}&text=${t}`,
  };
}

/** Pre-checked share text: says it is paid, promises no income (rules 5–6). */
export function shareText(displayName: string): string {
  return `ลองใช้ Bisedd ออกใบเสร็จ ใบกำกับภาษี และทำบัญชีอัตโนมัติ — แนะนำโดย ${displayName} (ได้ค่าตอบแทนเมื่อมีการซื้อ)`;
}

export function partnerUrl(appUrl: string, code: string, slug?: string | null): string {
  const base = appUrl.replace(/\/+$/, "");
  return slug ? `${base}/p/${code}/${slug}` : `${base}/p/${code}`;
}
