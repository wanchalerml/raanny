import type { Program } from "@raanny/db";
import { baht } from "@/lib/stats";

const KIND_TH: Record<string, string> = { lead: "ผู้สนใจที่ผ่านเกณฑ์", signup: "สมัคร", tutorial: "เล่นจบบทสอน", order: "คำสั่งซื้อ" };
const STAGE_TH: Record<string, string> = { deposit: "มัดจำ", delivery: "ส่งมอบ" };

/** One line in Thai saying how a program pays (FR-R71). No promise of income: it states the rule only. */
export function ruleText(p: Pick<Program, "rule">): string {
  const r = p.rule;
  if (r.type === "tiered") return "ขั้นบันได 5–25% ของยอดซื้อรายวันทั้งก้อน (ยอดไม่ถึง 1,000 บาทยกไปรวมได้ 30 วัน)";
  const parts: string[] = [];
  if (r.type === "percent") parts.push(`${r.bp / 100}% ของยอดก่อน VAT`);
  else if (r.packages) parts.push(Object.entries(r.packages).map(([k, v]) => `แพ็ก ${k} ฿${baht(v)}`).join(" · "));
  else parts.push(`฿${baht(r.amount_satang ?? 0)} ต่อครั้ง`);
  if (r.kinds) parts.push(`เมื่อ${r.kinds.map((k) => KIND_TH[k] ?? k).join("/")}`);
  if (r.per === "first_order") parts.push("เฉพาะครั้งแรกของลูกค้า");
  if (r.split) parts.push(`จ่าย ${r.split.length} งวด (${r.split.map((s) => `${STAGE_TH[s.stage] ?? s.stage} ${s.bp / 100}%`).join(" + ")})`);
  if (r.cap_month_satang) parts.push(`สูงสุด ฿${baht(r.cap_month_satang)}/เดือน`);
  return parts.join(" · ");
}

export function bindText(p: Pick<Program, "bind_months" | "attribution_days">): string {
  return `ลิงก์มีผล ${p.attribution_days} วันหลังคลิก · ผูกลูกค้า ${p.bind_months ? `${p.bind_months} เดือน` : "ไม่จำกัด"}`;
}
