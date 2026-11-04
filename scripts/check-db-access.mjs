#!/usr/bin/env node
// FR-R54a: only packages/db may query D1. Fails when any other source file calls .prepare( / DB.batch( / DB.exec(.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const roots = ["apps", "packages"].map((d) => join(root, d));
const allowed = join(root, "packages/db/src");
const skip = new Set(["node_modules", ".next", ".open-next", ".wrangler", "dist", "test"]);
const pattern = /\.prepare\s*\(|\bDB\s*\.\s*(batch|exec)\s*\(/;
const bad = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skip.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx|js|mjs)$/.test(name) && !p.startsWith(allowed)) {
      readFileSync(p, "utf8").split("\n").forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, "");
        if (pattern.test(code)) bad.push(`${relative(root, p)}:${i + 1}: ${line.trim()}`);
      });
    }
  }
}
roots.forEach(walk);
if (bad.length) {
  console.error("FR-R54a: database calls outside packages/db:\n" + bad.join("\n"));
  process.exit(1);
}
console.log("FR-R54a ok: no database calls outside packages/db");
