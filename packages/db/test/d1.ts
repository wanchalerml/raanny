// Test helper: a fresh in-memory D1 (Miniflare 4, workerd's local D1) with every migration applied.
// Miniflare 4 rather than wrangler's bundled 5.x alpha, whose options API is not documented yet.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Miniflare } from "miniflare";

const MIGRATIONS = join(__dirname, "../../../migrations");

/** Splits a migration file into statements; CREATE TRIGGER … END; stays one statement. */
export function splitSql(sql: string): string[] {
  const lines = sql.split("\n").filter((l) => !l.trim().startsWith("--"));
  const out: string[] = [];
  let cur: string[] = [];
  let inTrigger = false;
  for (const line of lines) {
    if (!cur.length && !line.trim()) continue;
    if (!cur.length && /^\s*CREATE\s+TRIGGER/i.test(line)) inTrigger = true;
    cur.push(line);
    const t = line.trim();
    if ((inTrigger && /^END;$/i.test(t)) || (!inTrigger && t.endsWith(";"))) {
      out.push(cur.join("\n").trim());
      cur = [];
      inTrigger = false;
    }
  }
  if (cur.join("").trim()) throw new Error("migration does not end with ;");
  return out.filter(Boolean);
}

export async function freshDb(): Promise<{ db: D1Database; dispose: () => Promise<void> }> {
  const mf = new Miniflare({ modules: true, script: "export default {}", d1Databases: { DB: "test" } });
  const db = (await mf.getD1Database("DB")) as unknown as D1Database;
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of splitSql(readFileSync(join(MIGRATIONS, file), "utf8"))) await db.prepare(stmt).run();
  }
  return { db, dispose: () => mf.dispose() };
}
