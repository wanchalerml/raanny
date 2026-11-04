// FR-R54b: every database function is told who is calling. Partner functions take partner_id from here,
// never from request input.
export type StaffRole = "reviewer" | "payout_approver" | "admin";

export type Actor =
  | { kind: "partner"; userId: string; partnerId: string | null }
  | { kind: "staff"; userId: string; email: string; roles: readonly StaffRole[] }
  | { kind: "system"; job: string }
  | { kind: "bisedd" };

export class DbAuthError extends Error {
  readonly code = "forbidden";
}

export class DbInputError extends Error {
  readonly code = "invalid";
}

/** admin holds every staff role. */
export function hasRole(actor: Actor, role: StaffRole): boolean {
  return actor.kind === "staff" && (actor.roles.includes(role) || actor.roles.includes("admin"));
}

export function requireRole(actor: Actor, role: StaffRole): void {
  if (!hasRole(actor, role)) throw new DbAuthError(`requires staff role ${role}`);
}

/** The partner id of a partner actor that has finished onboarding (FR-R54b: never taken from request input). */
export function requirePartner(actor: Actor): string {
  if (actor.kind !== "partner" || !actor.partnerId) throw new DbAuthError("requires a partner");
  return actor.partnerId;
}

export function actorId(actor: Actor): string | null {
  switch (actor.kind) {
    case "partner":
    case "staff":
      return actor.userId;
    case "system":
      return actor.job;
    case "bisedd":
      return null;
  }
}
