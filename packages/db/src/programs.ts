import { conversionCommission, CONVERSION_KINDS, landingUrl, parseRule, refundClawback, ruleProblems, type ConversionKind, type ProgramRule } from "@raanny/commission-core";
import type { D1Database, D1PreparedStatement } from "./d1-types";
import { DbAuthError, DbInputError, hasRole, requirePartner, requireRole, type Actor } from "./actor";
import { auditStatement } from "./audit";
import { newId } from "./ids";
import { bkkDate } from "./time";

// M1 multi-program base (docs/handover-brand.md section 7, brand-30; SPEC FR-R70–R77). Bisedd is program 1 and its
// path (IC-03 events → sales → nightly tiered close) is unchanged; other programs pay per conversion.

export type ProgramStatus = "draft" | "active" | "paused";
export type { ConversionKind } from "@raanny/commission-core";
export type Program = {
  id: string; name: string; seller_name: string; tagline: string | null; owner_kind: "internal" | "external";
  landing_url: string; cta_label: string; source_kind: "bisedd_webhook" | "webhook" | "manual"; rule: ProgramRule;
  attribution_days: number; bind_months: number | null; hold_days: number | null; terms_version: string;
  webhook_secret_ref: string | null; status: ProgramStatus; sort_order: number;
};

type ProgramRow = Omit<Program, "rule"> & { rule_json: string };
const PROGRAM_COLS = `id, name, seller_name, tagline, owner_kind, landing_url, cta_label, source_kind, rule_json, attribution_days,
  bind_months, hold_days, terms_version, webhook_secret_ref, status, sort_order`;
const toProgram = ({ rule_json, ...r }: ProgramRow): Program => ({ ...r, rule: parseRule(rule_json) });

/** Public facts of one program (any status), or null. */
export async function getProgram(db: D1Database, id: string): Promise<Program | null> {
  const row = await db.prepare(`SELECT ${PROGRAM_COLS} FROM programs WHERE id = ?`).bind(id).first<ProgramRow>();
  return row ? toProgram(row) : null;
}

/** Partners see active programs; staff see every program. */
export async function listPrograms(db: D1Database, actor: Actor): Promise<Program[]> {
  const all = actor.kind === "staff";
  const { results } = await db.prepare(`SELECT ${PROGRAM_COLS} FROM programs WHERE ?1 = 1 OR status = 'active' ORDER BY sort_order, id`)
    .bind(all ? 1 : 0).all<ProgramRow>();
  return results.map(toProgram);
}

export type EnrollmentStatus = "pending" | "approved" | "rejected" | "suspended";

/** The enrollment that counts: an internal program approves a verified partner by itself (handover section 7). */
function effectiveStatus(e: { status: EnrollmentStatus; owner_kind: string; partner_status: string } | null): EnrollmentStatus | null {
  if (!e) return null;
  if (e.status === "pending" && e.owner_kind === "internal" && e.partner_status === "verified") return "approved";
  return e.status;
}

async function enrollment(db: D1Database, partnerId: string, programId: string) {
  return db
    .prepare(
      `SELECT e.status, g.owner_kind, g.status AS program_status, p.status AS partner_status
       FROM program_enrollments e JOIN programs g ON g.id = e.program_id JOIN partners p ON p.id = e.partner_id
       WHERE e.partner_id = ? AND e.program_id = ?`,
    )
    .bind(partnerId, programId)
    .first<{ status: EnrollmentStatus; owner_kind: string; program_status: ProgramStatus; partner_status: string }>();
}

/** A partner may make links for a program they joined (not rejected/suspended) while it is active. */
export async function canUseProgram(db: D1Database, partnerId: string, programId: string): Promise<boolean> {
  const e = await enrollment(db, partnerId, programId);
  if (!e || e.program_status !== "active") return false;
  return e.status === "pending" || e.status === "approved";
}

export type MyProgram = Program & { enrollment: EnrollmentStatus | null; accepted_terms_version: string | null };

/** FR-R70: the active programs with the caller's enrollment in each. */
export async function myPrograms(db: D1Database, actor: Actor): Promise<MyProgram[]> {
  const partnerId = requirePartner(actor);
  const [programs, mine] = await Promise.all([
    listPrograms(db, actor),
    db.prepare(
      `SELECT e.program_id, e.status, e.accepted_terms_version, g.owner_kind, p.status AS partner_status
       FROM program_enrollments e JOIN programs g ON g.id = e.program_id JOIN partners p ON p.id = e.partner_id WHERE e.partner_id = ?`,
    ).bind(partnerId).all<{ program_id: string; status: EnrollmentStatus; accepted_terms_version: string; owner_kind: string; partner_status: string }>(),
  ]);
  const byId = new Map(mine.results.map((m) => [m.program_id, m]));
  return programs.map((p) => {
    const m = byId.get(p.id) ?? null;
    return { ...p, enrollment: effectiveStatus(m), accepted_terms_version: m?.accepted_terms_version ?? null };
  });
}

/** FR-R70: join a program by accepting its terms (internal: approved once the partner is verified; external: reviewed). */
export async function enrollProgram(db: D1Database, actor: Actor, programId: string, acceptTerms: boolean, now: number = Date.now()): Promise<EnrollmentStatus> {
  const partnerId = requirePartner(actor);
  if (!acceptTerms) throw new DbInputError("ต้องยอมรับเงื่อนไขของโปรแกรมก่อน");
  const [program, partner, existing] = await Promise.all([
    getProgram(db, programId),
    db.prepare(`SELECT status FROM partners WHERE id = ?`).bind(partnerId).first<{ status: string }>(),
    db.prepare(`SELECT status FROM program_enrollments WHERE partner_id = ? AND program_id = ?`).bind(partnerId, programId).first<{ status: EnrollmentStatus }>(),
  ]);
  if (!program || program.status !== "active") throw new DbInputError("โปรแกรมนี้ยังไม่เปิด");
  if (!partner || partner.status === "suspended" || partner.status === "closed") throw new DbInputError("บัญชีนี้เข้าร่วมโปรแกรมไม่ได้");
  if (existing?.status === "rejected" || existing?.status === "suspended") throw new DbInputError("เข้าร่วมโปรแกรมนี้ไม่ได้ ติดต่อทีมงาน");
  const status: EnrollmentStatus = program.owner_kind === "internal" && partner.status === "verified" ? "approved" : "pending";
  await db.batch([
    db
      .prepare(
        `INSERT INTO program_enrollments (partner_id, program_id, status, accepted_terms_version, accepted_at, approved_by, approved_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?5, ?5)
         ON CONFLICT (partner_id, program_id) DO UPDATE SET accepted_terms_version = ?4, accepted_at = ?5, updated_at = ?5,
           status = CASE WHEN program_enrollments.status = 'approved' THEN 'approved' ELSE ?3 END,
           approved_by = coalesce(program_enrollments.approved_by, ?6), approved_at = coalesce(program_enrollments.approved_at, ?7)`,
      )
      .bind(partnerId, programId, status, program.terms_version, now, status === "approved" ? "auto-internal" : null, status === "approved" ? now : null),
    auditStatement(db, actor, "program.enroll", { table: "program_enrollments", id: `${partnerId}:${programId}` }, { status, terms_version: program.terms_version }, now),
  ]);
  return existing?.status === "approved" ? "approved" : status;
}

/** Admin: draft → active → paused (a paused program keeps its links but credits nothing new). */
export async function setProgramStatus(db: D1Database, actor: Actor, programId: string, status: ProgramStatus, now: number = Date.now()): Promise<void> {
  requireRole(actor, "admin");
  if (!["draft", "active", "paused"].includes(status)) throw new DbInputError("สถานะไม่ถูกต้อง");
  const p = await getProgram(db, programId);
  if (!p) throw new DbInputError("ไม่พบโปรแกรม");
  if (programId === "bisedd" && status !== "active") throw new DbInputError("โปรแกรม Bisedd ต้องเปิดอยู่เสมอ");
  await db.batch([
    db.prepare(`UPDATE programs SET status = ?, updated_at = ? WHERE id = ?`).bind(status, now, programId),
    auditStatement(db, actor, "program.status", { table: "programs", id: programId }, { from: p.status, to: status }, now),
  ]);
}

/** Admin: change a program's rule set (checked by commission-core first). Applies to conversions from now on. */
export async function setProgramRule(db: D1Database, actor: Actor, programId: string, rule: unknown, now: number = Date.now()): Promise<void> {
  requireRole(actor, "admin");
  const problems = ruleProblems(rule);
  if (problems.length) throw new DbInputError(`กติกาไม่ถูกต้อง: ${problems.join(" · ")}`);
  const p = await getProgram(db, programId);
  if (!p) throw new DbInputError("ไม่พบโปรแกรม");
  if ((p.rule.type === "tiered") !== ((rule as { type: string }).type === "tiered")) throw new DbInputError("เปลี่ยนระหว่างขั้นบันไดกับแบบต่อ conversion ไม่ได้");
  await db.batch([
    db.prepare(`UPDATE programs SET rule_json = ?, updated_at = ? WHERE id = ?`).bind(JSON.stringify(rule), now, programId),
    auditStatement(db, actor, "program.rule", { table: "programs", id: programId }, { from: p.rule, to: rule }, now),
  ]);
}

/** Admin/reviewer: approve, reject or suspend one partner in one program. */
export async function reviewEnrollment(
  db: D1Database, actor: Actor, partnerId: string, programId: string, status: Exclude<EnrollmentStatus, "pending">, now: number = Date.now(),
): Promise<void> {
  requireRole(actor, "reviewer");
  if (!["approved", "rejected", "suspended"].includes(status)) throw new DbInputError("สถานะไม่ถูกต้อง");
  const [r] = await db.batch([
    db.prepare(`UPDATE program_enrollments SET status = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE partner_id = ? AND program_id = ?`)
      .bind(status, actor.kind === "staff" ? actor.email : null, now, now, partnerId, programId),
    auditStatement(db, actor, "program.enrollment_review", { table: "program_enrollments", id: `${partnerId}:${programId}` }, { status }, now),
  ]);
  if (!r.meta.changes) throw new DbInputError("ไม่พบการเข้าร่วมนี้");
}

// ---------------------------------------------------------------------------------------------------------------
// Conversions (Partner API 2026-12 and manual confirmation) → ledger
// ---------------------------------------------------------------------------------------------------------------

export type ConversionInput = {
  programId: string;
  conversionRef: string;
  eventId: string | null;
  /** the referral code the customer arrived with or typed; a typed code wins over a link (FR-R19) */
  code?: string | null;
  clickId?: string | null;
  /** staff confirmation names the partner directly */
  partnerId?: string | null;
  customerRef?: string | null;
  kind: ConversionKind;
  stage?: string | null;
  package?: string | null;
  amountSatang: number;
  occurredAt: number;
  /** When Raanny received the event (inbox). The hold before payout counts from the later of this and occurredAt. */
  receivedAt?: number;
  source: "webhook" | "manual";
};

/** An event time from a sender may be at most this far ahead of the moment Raanny received the event. */
export const EVENT_FUTURE_TOLERANCE_MS = 5 * 60_000;

/** The sender's time is not in the future (beyond the tolerance) compared with when the event arrived. */
export function eventTimeOk(eventAt: number, receivedAt: number): boolean {
  return eventAt <= receivedAt + EVENT_FUTURE_TOLERANCE_MS;
}

export type ConversionStatus = "credited" | "zero" | "not_attributed" | "not_enrolled" | "program_inactive" | "reversed";
export type ConversionPlan =
  | { duplicate: true; id: string; status: ConversionStatus; commission_satang: number }
  | { duplicate: false; id: string; status: ConversionStatus; commission_satang: number; reason: string | null; partner_id: string | null; statements: D1PreparedStatement[] };

const REF_RE = /^[A-Za-z0-9_:.\-]{1,80}$/;

function addMonths(ms: number, months: number): number {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.getTime();
}

/** Who gets a conversion: the bound customer's partner, else a typed code, else the link click (within attribution_days). */
async function attribute(
  db: D1Database, program: Program, c: ConversionInput,
): Promise<{ partnerId: string | null; via: "code" | "link" | "manual" | null; bound: boolean; reason: string | null }> {
  if (c.customerRef) {
    const b = await db.prepare(`SELECT partner_id, bound_until FROM program_customers WHERE program_id = ? AND customer_ref = ?`)
      .bind(program.id, c.customerRef).first<{ partner_id: string; bound_until: number | null }>();
    if (b) {
      if (b.bound_until !== null && c.occurredAt > b.bound_until) return { partnerId: null, via: null, bound: true, reason: "binding ended" };
      return { partnerId: b.partner_id, via: null, bound: true, reason: null };
    }
  }
  if (c.source === "manual" && c.partnerId) return { partnerId: c.partnerId, via: "manual", bound: false, reason: null };
  if (c.code) {
    const r = await db.prepare(`SELECT partner_id FROM referral_codes WHERE code = ?`).bind(c.code.trim().toUpperCase()).first<{ partner_id: string }>();
    if (r) return { partnerId: r.partner_id, via: "code", bound: false, reason: null };
  }
  if (c.clickId) {
    const k = await db.prepare(`SELECT partner_id, program_id, at FROM clicks WHERE id = ?`).bind(c.clickId).first<{ partner_id: string; program_id: string; at: number }>();
    if (k && k.program_id === program.id && c.occurredAt - k.at <= program.attribution_days * 86_400_000 && c.occurredAt >= k.at - 3_600_000) {
      return { partnerId: k.partner_id, via: "link", bound: false, reason: null };
    }
  }
  return { partnerId: null, via: null, bound: false, reason: "no code or click of this program" };
}

/**
 * The statements that record one conversion and its commission (FR-R71), to run in one batch (with the inbox mark).
 * The same conversion_ref of a program is recorded once; a re-send returns the first result.
 */
export async function planConversion(db: D1Database, actor: Actor, c: ConversionInput, now: number = Date.now()): Promise<ConversionPlan> {
  if (actor.kind !== "system" && !hasRole(actor, "admin")) throw new DbAuthError("requires a system job or an admin");
  if (!REF_RE.test(c.conversionRef)) throw new DbInputError("conversion_ref");
  if (!CONVERSION_KINDS.includes(c.kind)) throw new DbInputError("kind");
  if (!Number.isSafeInteger(c.amountSatang) || c.amountSatang < 0) throw new DbInputError("amount_satang");
  if (!Number.isFinite(c.occurredAt)) throw new DbInputError("occurred_at");
  if (c.customerRef && !REF_RE.test(c.customerRef)) throw new DbInputError("customer_ref");
  const program = await getProgram(db, c.programId);
  if (!program) throw new DbInputError("unknown program");
  if (program.rule.type === "tiered") throw new DbInputError("this program is paid by the nightly close, not per conversion");
  const seen = await db.prepare(`SELECT id, status, commission_satang FROM conversions WHERE program_id = ? AND conversion_ref = ?`)
    .bind(program.id, c.conversionRef).first<{ id: string; status: ConversionStatus; commission_satang: number }>();
  if (seen) return { duplicate: true, ...seen };

  const id = newId("cv");
  const day = bkkDate(c.occurredAt);
  const who = await attribute(db, program, c);
  let status: ConversionStatus;
  let commission = 0;
  let reason: string | null = who.reason;
  if (program.status !== "active") {
    status = "program_inactive";
    reason = `program is ${program.status}`;
  } else if (!who.partnerId) {
    status = "not_attributed";
  } else {
    const e = await enrollment(db, who.partnerId, program.id);
    const eff = effectiveStatus(e ? { status: e.status, owner_kind: e.owner_kind, partner_status: e.partner_status } : null);
    if (eff !== "approved" || e?.partner_status === "suspended" || e?.partner_status === "closed") {
      status = "not_enrolled";
      reason = eff ? `enrollment ${eff}` : "partner has not joined this program";
    } else {
      const [first, month] = await db.batch<{ n: number }>([
        db.prepare(`SELECT count(*) AS n FROM conversions WHERE program_id = ? AND customer_ref = ? AND status IN ('credited', 'zero', 'reversed')`)
          .bind(program.id, c.customerRef ?? "\u0000"),
        db.prepare(`SELECT coalesce(sum(commission_satang), 0) AS n FROM conversions WHERE program_id = ? AND partner_id = ? AND status = 'credited' AND substr(occurred_day, 1, 7) = ?`)
          .bind(program.id, who.partnerId, day.slice(0, 7)),
      ]);
      const r = conversionCommission(program.rule, {
        kind: c.kind, amountSatang: c.amountSatang, stage: c.stage ?? null, package: c.package ?? null,
        firstForCustomer: Number(first.results[0]?.n ?? 0) === 0, earnedThisMonthSatang: Number(month.results[0]?.n ?? 0),
      });
      commission = r.commissionSatang;
      status = commission > 0 ? "credited" : "zero";
      reason = r.reason;
    }
  }
  const partnerId = status === "not_attributed" || status === "program_inactive" ? null : who.partnerId;
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO conversions (id, program_id, conversion_ref, event_id, partner_id, customer_ref, kind, stage, package, amount_satang,
           commission_satang, status, reason, occurred_at, occurred_day, source, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, program.id, c.conversionRef, c.eventId, partnerId, c.customerRef ?? null, c.kind, c.stage ?? null, c.package ?? null,
        c.amountSatang, commission, status, reason, c.occurredAt, day, c.source, actor.kind === "staff" ? actor.email : null, now, now),
  ];
  // the customer stays with this partner from the first credited (or zero) conversion, for bind_months
  if (c.customerRef && partnerId && !who.bound && (status === "credited" || status === "zero")) {
    statements.push(
      db
        .prepare(
          `INSERT INTO program_customers (program_id, customer_ref, partner_id, via, click_id, first_at, bound_until, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (program_id, customer_ref) DO NOTHING`,
        )
        .bind(program.id, c.customerRef, partnerId, who.via ?? "code", c.clickId ?? null, c.occurredAt,
          program.bind_months === null ? null : addMonths(c.occurredAt, program.bind_months), now),
    );
  }
  if (status === "credited" && partnerId) {
    statements.push(
      db
        .prepare(
          `INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, note, created_by, created_at, program_id)
           VALUES (?, ?, 'commission', ?, ?, 'conversions', ?, ?, ?, ?, ?) ON CONFLICT (kind, ref_table, ref_id) DO NOTHING`,
        )
        // the hold counts from the later of the event's day and the day Raanny received it (a back-dated event
        // does not shorten it); the conversion itself keeps the event's own day (occurred_day) for reports
        .bind(newId("le"), partnerId, commission, c.receivedAt !== undefined ? bkkDate(Math.max(c.occurredAt, c.receivedAt)) : day, id, `${program.id} ${c.kind} ${c.conversionRef}`.slice(0, 300),
          actor.kind === "staff" ? actor.email : null, now, program.id),
    );
  }
  statements.push(auditStatement(db, actor, "conversion.record", { table: "conversions", id },
    { program_id: program.id, conversion_ref: c.conversionRef, status, commission_satang: commission, reason, source: c.source }, now));
  return { duplicate: false, id, status, commission_satang: commission, reason, partner_id: partnerId, statements };
}

/** FR-R73: a conversion the seller takes back (cancelled, returned, fake lead) — clawback of what it credited. */
export async function planConversionReversal(
  db: D1Database, actor: Actor, programId: string, conversionRef: string, reason: string, now: number = Date.now(),
): Promise<{ found: boolean; statements: D1PreparedStatement[]; clawback_satang: number }> {
  if (actor.kind !== "system" && !hasRole(actor, "admin")) throw new DbAuthError("requires a system job or an admin");
  const cv = await db.prepare(`SELECT id, partner_id, status, commission_satang FROM conversions WHERE program_id = ? AND conversion_ref = ?`)
    .bind(programId, conversionRef).first<{ id: string; partner_id: string | null; status: ConversionStatus; commission_satang: number }>();
  if (!cv) return { found: false, statements: [], clawback_satang: 0 };
  if (cv.status === "reversed") return { found: true, statements: [], clawback_satang: 0 };
  const text = reason.trim().slice(0, 200) || "reversed";
  const statements: D1PreparedStatement[] = [
    db.prepare(`UPDATE conversions SET status = 'reversed', reason = ?, updated_at = ? WHERE id = ? AND status <> 'reversed'`).bind(text, now, cv.id),
  ];
  const back = cv.status === "credited" && cv.partner_id ? cv.commission_satang : 0;
  if (back > 0) {
    statements.push(
      db
        .prepare(
          `INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, note, created_by, created_at, program_id)
           VALUES (?, ?, 'clawback', ?, ?, 'conversions', ?, ?, ?, ?, ?) ON CONFLICT (kind, ref_table, ref_id) DO NOTHING`,
        )
        .bind(newId("le"), cv.partner_id, -back, bkkDate(now), cv.id, `reversed: ${text}`.slice(0, 300), actor.kind === "staff" ? actor.email : null, now, programId),
    );
  }
  statements.push(auditStatement(db, actor, "conversion.reverse", { table: "conversions", id: cv.id }, { reason: text, clawback_satang: back }, now));
  return { found: true, statements, clawback_satang: back };
}

/**
 * FR-R74: an admin confirms a conversion by hand (programs whose source is "manual": cars-rental, platform-build).
 * Same rules and ledger as the API; the admin names the partner.
 */
export async function confirmConversion(
  db: D1Database, actor: Actor,
  input: { programId: string; partnerId: string; conversionRef: string; customerRef?: string | null; kind: ConversionKind; amountSatang: number;
    stage?: string | null; package?: string | null; occurredAt?: number; note?: string },
  now: number = Date.now(),
): Promise<{ id: string; status: ConversionStatus; commission_satang: number; reason: string | null }> {
  requireRole(actor, "admin");
  const program = await getProgram(db, input.programId);
  if (!program) throw new DbInputError("ไม่พบโปรแกรม");
  if (program.source_kind !== "manual") throw new DbInputError("โปรแกรมนี้รับ conversion จาก API เท่านั้น");
  const plan = await planConversion(db, actor, {
    programId: input.programId, conversionRef: input.conversionRef, eventId: null, partnerId: input.partnerId,
    customerRef: input.customerRef ?? null, kind: input.kind, stage: input.stage ?? null, package: input.package ?? null,
    amountSatang: input.amountSatang, occurredAt: input.occurredAt ?? now, source: "manual",
  }, now);
  if (plan.duplicate) throw new DbInputError("conversion นี้บันทึกแล้ว");
  // a hand confirmation that would credit nobody is refused, not stored (the reference stays free for a retry)
  if (plan.status === "not_enrolled") throw new DbInputError("พาร์ทเนอร์ยังไม่ได้เข้าร่วมโปรแกรมนี้ (หรือยังไม่ยืนยันตัวตน)");
  if (plan.status === "program_inactive") throw new DbInputError("โปรแกรมนี้ยังไม่เปิด");
  await db.batch(plan.statements);
  return { id: plan.id, status: plan.status, commission_satang: plan.commission_satang, reason: plan.reason };
}

export async function reverseConversion(db: D1Database, actor: Actor, programId: string, conversionRef: string, reason: string, now: number = Date.now()): Promise<number> {
  requireRole(actor, "admin");
  if (reason.trim().length < 3) throw new DbInputError("ใส่เหตุผล");
  const plan = await planConversionReversal(db, actor, programId, conversionRef, reason, now);
  if (!plan.found) throw new DbInputError("ไม่พบ conversion");
  if (plan.statements.length) await db.batch(plan.statements);
  return plan.clawback_satang;
}

export type ConversionRow = {
  id: string; program_id: string; conversion_ref: string; partner_id: string | null; display_name: string | null; kind: string;
  stage: string | null; package: string | null; amount_satang: number; commission_satang: number; status: ConversionStatus;
  reason: string | null; occurred_day: string; source: string;
};

/** Admin list (newest first). */
export async function listConversions(db: D1Database, actor: Actor, opts: { programId?: string; limit?: number } = {}): Promise<ConversionRow[]> {
  requireRole(actor, "reviewer");
  const { results } = await db
    .prepare(
      `SELECT c.id, c.program_id, c.conversion_ref, c.partner_id, p.display_name, c.kind, c.stage, c.package, c.amount_satang, c.commission_satang,
              c.status, c.reason, c.occurred_day, c.source
       FROM conversions c LEFT JOIN partners p ON p.id = c.partner_id
       WHERE ?1 IS NULL OR c.program_id = ?1 ORDER BY c.created_at DESC LIMIT ?2`,
    )
    .bind(opts.programId ?? null, Math.min(Math.max(opts.limit ?? 100, 1), 500))
    .all<ConversionRow>();
  return results;
}

/** FR-R75: the caller's balance per program (commission, clawbacks, adjustments; payouts are across programs). */
export async function myProgramEarnings(db: D1Database, actor: Actor): Promise<{ program_id: string; name: string; earned_satang: number; conversions: number }[]> {
  const partnerId = requirePartner(actor);
  const { results } = await db
    .prepare(
      `SELECT g.id AS program_id, g.name,
              (SELECT coalesce(sum(amount_satang), 0) FROM ledger_entries l WHERE l.partner_id = ?1 AND l.program_id = g.id AND l.kind IN ('commission', 'clawback')) AS earned_satang,
              (SELECT count(*) FROM conversions c WHERE c.partner_id = ?1 AND c.program_id = g.id AND c.status = 'credited') AS conversions
       FROM programs g
       WHERE EXISTS (SELECT 1 FROM program_enrollments e WHERE e.partner_id = ?1 AND e.program_id = g.id)
          OR EXISTS (SELECT 1 FROM ledger_entries l WHERE l.partner_id = ?1 AND l.program_id = g.id)
       ORDER BY g.sort_order, g.id`,
    )
    .bind(partnerId)
    .all<{ program_id: string; name: string; earned_satang: number; conversions: number }>();
  return results;
}

/** Public, for /p/<code>: the active programs this partner may share (joined, not rejected/suspended), Bisedd first. */
export async function partnerPublicPrograms(db: D1Database, partnerId: string): Promise<Program[]> {
  const { results } = await db
    .prepare(
      `SELECT ${PROGRAM_COLS.split(",").map((c) => `g.${c.trim()}`).join(", ")} FROM programs g JOIN program_enrollments e ON e.program_id = g.id
       WHERE e.partner_id = ? AND g.status = 'active' AND e.status IN ('pending', 'approved') ORDER BY g.sort_order, g.id`,
    )
    .bind(partnerId)
    .all<ProgramRow>();
  return results.map(toProgram);
}

/** The program's landing address for a visitor of this partner (commission-core fills and encodes the template). */
export function landingUrlFor(program: Pick<Program, "landing_url">, v: { code: string; rclk: string | null; campaign: string | null }): string {
  return landingUrl(program.landing_url, v);
}

/**
 * M2 (FR-R78): a refund of a program payment (IC-12 payment.refunded). Claws back in proportion to the amount refunded;
 * partial refunds add up. Unknown payment = not found (the inbox waits); the same refund_ref twice = duplicate.
 */
export async function planConversionRefund(
  db: D1Database, actor: Actor,
  r: { programId: string; refundRef: string; paymentRef: string; amountSatang: number; refundedAt: number; eventId: string | null },
  now: number = Date.now(),
): Promise<{ found: boolean; duplicate: boolean; clawback_satang: number; statements: D1PreparedStatement[] }> {
  if (actor.kind !== "system" && !hasRole(actor, "admin")) throw new DbAuthError("requires a system job or an admin");
  if (!REF_RE.test(r.refundRef) || !REF_RE.test(r.paymentRef)) throw new DbInputError("refund_ref / payment_ref");
  if (!Number.isSafeInteger(r.amountSatang) || r.amountSatang < 0) throw new DbInputError("amount_satang");
  const seen = await db.prepare(`SELECT clawback_satang FROM conversion_refunds WHERE program_id = ? AND refund_ref = ?`).bind(r.programId, r.refundRef)
    .first<{ clawback_satang: number }>();
  if (seen) return { found: true, duplicate: true, clawback_satang: seen.clawback_satang, statements: [] };
  const cv = await db
    .prepare(
      `SELECT id, partner_id, status, amount_satang, commission_satang, refunded_satang,
              (SELECT coalesce(sum(clawback_satang), 0) FROM conversion_refunds WHERE conversion_id = conversions.id) AS clawed
       FROM conversions WHERE program_id = ? AND conversion_ref = ?`,
    )
    .bind(r.programId, r.paymentRef)
    .first<{ id: string; partner_id: string | null; status: ConversionStatus; amount_satang: number; commission_satang: number; refunded_satang: number; clawed: number }>();
  if (!cv) return { found: false, duplicate: false, clawback_satang: 0, statements: [] };
  const back = cv.status === "credited" && cv.partner_id
    ? refundClawback({ commissionSatang: cv.commission_satang, amountSatang: cv.amount_satang, refundedBeforeSatang: cv.refunded_satang, clawedBeforeSatang: cv.clawed, refundSatang: r.amountSatang })
    : 0;
  const statements: D1PreparedStatement[] = [
    db.prepare(`INSERT INTO conversion_refunds (program_id, refund_ref, conversion_id, amount_satang, clawback_satang, refunded_at, event_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(r.programId, r.refundRef, cv.id, r.amountSatang, back, r.refundedAt, r.eventId, now),
    db.prepare(`UPDATE conversions SET refunded_satang = refunded_satang + ?, updated_at = ? WHERE id = ?`).bind(r.amountSatang, now, cv.id),
  ];
  if (back > 0) {
    statements.push(
      db
        .prepare(
          `INSERT INTO ledger_entries (id, partner_id, kind, amount_satang, entry_date, ref_table, ref_id, note, created_by, created_at, program_id)
           VALUES (?, ?, 'clawback', ?, ?, 'conversion_refunds', ?, ?, NULL, ?, ?) ON CONFLICT (kind, ref_table, ref_id) DO NOTHING`,
        )
        .bind(newId("le"), cv.partner_id, -back, bkkDate(r.refundedAt), `${r.programId}:${r.refundRef}`, `refund ${r.refundRef} of ${r.paymentRef}`.slice(0, 300), now, r.programId),
    );
  }
  statements.push(auditStatement(db, actor, "conversion.refund", { table: "conversions", id: cv.id }, { refund_ref: r.refundRef, amount_satang: r.amountSatang, clawback_satang: back }, now));
  return { found: true, duplicate: false, clawback_satang: back, statements };
}
