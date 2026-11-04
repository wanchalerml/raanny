#!/usr/bin/env node
// SPEC-D1 limits: Workers Free allows ~3 MB compressed per Worker (to be confirmed, Q-D2). Warn at 2.7 MB, fail at 3 MB.
// Usage: node scripts/check-bundle-size.mjs <dir with the wrangler --dry-run --outdir output> <name>
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

const [dir, name = dir] = process.argv.slice(2);
if (!dir) throw new Error("usage: check-bundle-size.mjs <outdir> [name]");
let gz = 0;
const walk = (d) => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (!f.endsWith(".map")) gz += gzipSync(readFileSync(p), { level: 9 }).length;
  }
};
walk(dir);
const mb = gz / 1024 / 1024;
const line = `${name}: ${mb.toFixed(2)} MB compressed`;
if (mb >= 3) { console.error(`${line} — over the Workers Free limit`); process.exit(1); }
if (mb >= 2.7) console.warn(`::warning::${line} — close to the Workers Free limit (3 MB)`);
console.log(line);
