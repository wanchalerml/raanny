import type { D1Database } from "./d1-types";
import type { StaffRole } from "./actor";

// FR-R01f: used by the sign-in flow (before an actor exists) to decide whether a Google account is staff.
export async function staffRolesForEmail(db: D1Database, email: string): Promise<StaffRole[]> {
  const { results } = await db
    .prepare(`SELECT role FROM staff_roles WHERE email = ? ORDER BY role`)
    .bind(email.trim().toLowerCase())
    .all<{ role: StaffRole }>();
  return results.map((r) => r.role);
}
