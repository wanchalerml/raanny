import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "../src/proxy";

describe("FR-R50 / FR-R52 proxy", () => {
  it("sets a nonce CSP and the security headers", () => {
    const res = proxy(new NextRequest("https://raanny.bisedd.com/"));
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("never touches cookies, including Bisedd's bisedd_* cookies sent to .bisedd.com", () => {
    const req = new NextRequest("https://raanny.bisedd.com/p/ABCD", {
      headers: { cookie: "bisedd_src=%7B%7D; bisedd_in=1" },
    });
    const res = proxy(req);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.cookies.getAll()).toHaveLength(0);
  });
});

describe("FR-R52 source guard", () => {
  it("no source file names a bisedd_ cookie", async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    const { join } = await import("node:path");
    const root = join(__dirname, "../src");
    const files: string[] = [];
    const walk = async (dir: string) => {
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (/\.(ts|tsx)$/.test(e.name)) files.push(p);
      }
    };
    await walk(root);
    for (const f of files) {
      const src = await readFile(f, "utf8");
      // proxy.ts mentions the name only in a comment explaining the rule.
      const code = src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(code, f).not.toMatch(/bisedd_[a-z]/);
    }
  });
});
