import Link from "next/link";
import { redirect } from "next/navigation";
import { getSetting, hasRole, scheduleFor, type SettingKey } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { lastDays } from "@/lib/server/landing-view";
import { baht } from "@/lib/stats";
import { reservedCodeAction, settingAction, tierAction } from "../actions";

const EDITABLE: { key: SettingKey; label: string; hint: string }[] = [
  { key: "attribution_days", label: "ลิงก์มีผลกี่วันหลังคลิก (FR-R19)", hint: "1–365 · ต้องตรงกับ attribution_days ฝั่ง Bisedd (brand-08)" },
  { key: "bind_months", label: "ผูกลูกค้ากี่เดือนหลังซื้อครั้งแรก (FR-R19)", hint: "เว้นว่าง = ไม่จำกัด · 12 ตาม brand-07 (ลูกค้าที่ผูกไปแล้วใช้วันสิ้นสุดเดิม)" },
  { key: "payout_hold_days", label: "ค่าคอมโอนได้กี่วันหลังวันปิดยอด", hint: "0–90 · 30 ตาม brand-06 (รายการปรับยอดโอนได้ทันที)" },
  { key: "min_payout_satang", label: "ยอดโอนขั้นต่ำต่อครั้ง (สตางค์)", hint: "50000 = 500 บาท (brand-15) · ต่ำกว่านี้รอรอบถัดไป" },
  { key: "negative_alert_days", label: "แจ้งเตือนยอดติดลบค้างเกินกี่วัน", hint: "1–365 · 90 ตาม brand-06 (แจ้งในหน้าเจ้าหน้าที่ ไม่ทวงเงินคืน)" },
  { key: "partner_signup", label: "การรับสมัครพาร์ทเนอร์", hint: "closed / staff_only / open — open หลังนักกฎหมายตรวจเท่านั้น (R6)" },
  { key: "count_test_sales", label: "นับยอดซื้อโหมดทดสอบ", hint: "true / false — true เฉพาะตอนทดสอบกับ Bisedd" },
  { key: "mcp_enabled", label: "การเชื่อมต่อ Claude (MCP)", hint: "false = ปิด (ทุกคำขอตอบ 503) · [\"KELVIN\"] = เปิดเฉพาะรหัสในรายการ (ช่วง KOOL ทดสอบ) · true = เปิดทุกคน หลังทดสอบจาก Claude.ai ครบทุก tool (#mcp-all-raanny)" },
];

// FR-R47: settings with history (a new row from now, never back-dated) and FR-R25 rate schedules from a future day.
export default async function SettingsPage() {
  const { actor } = await requireViewer("/admin/settings");
  if (actor.kind !== "staff" || !hasRole(actor, "admin")) redirect("/admin");
  const { DB } = await getEnv();
  const values = await Promise.all(EDITABLE.map((e) => getSetting(DB, actor, e.key)));
  const today = lastDays(1).to;
  const current = await scheduleFor(DB, today);
  const input = "rounded-md border border-slate-300 px-2 py-1 text-sm";
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-sm"><Link href="/admin" className="underline">← เจ้าหน้าที่</Link></p>
      <h1 className="mt-2 text-2xl font-bold">ค่าตั้ง</h1>
      <section className="mt-6 flex flex-col gap-4">
        {EDITABLE.map((e, i) => (
          <ActionForm key={e.key} action={settingAction} submit="บันทึก" className="flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 p-3">
            <input type="hidden" name="key" value={e.key} />
            <label className="flex flex-1 flex-col gap-1 text-sm"><span className="font-medium">{e.label}</span>
              <input name="value" defaultValue={values[i] === null || values[i] === undefined ? "" : Array.isArray(values[i]) ? JSON.stringify(values[i]) : String(values[i])} className={input} />
              <span className="text-xs text-slate-500">{e.hint}</span></label>
            <input name="note" placeholder="หมายเหตุ" className={input} />
          </ActionForm>
        ))}
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold">ชุดอัตราค่าคอม (FR-R25)</h2>
        <p className="mt-1 text-sm text-slate-700">ใช้อยู่ (ตั้งแต่ {current.effective_from}): ขั้นต่ำ {baht(current.schedule.minSatang)} · ยกยอด {current.schedule.carryDays} รอบ ·{" "}
          {current.schedule.tiers.map(([min, bp]) => `≥ ${baht(min)} = ${bp / 100}%`).join(" · ")}</p>
        <ActionForm action={tierAction} submit="เพิ่มชุดอัตราใหม่" sticky className="mt-3 flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
          <div className="flex flex-wrap gap-2 text-sm">
            <label className="flex flex-col gap-1">มีผลตั้งแต่<input type="date" name="from" required min={today} className={input} /></label>
            <label className="flex flex-col gap-1">ขั้นต่ำ (บาท)<input name="minimum" required inputMode="decimal" defaultValue={current.schedule.minSatang / 100} className={input} /></label>
            <label className="flex flex-col gap-1">ยกยอด (รอบ)<input name="carry" required inputMode="numeric" defaultValue={current.schedule.carryDays} className={input} /></label>
          </div>
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="grid grid-cols-2 gap-2 text-sm sm:flex">
              <input name={`min${i}`} inputMode="decimal" placeholder="ยอดตั้งแต่ (บาท)" defaultValue={current.schedule.tiers[i] ? current.schedule.tiers[i][0] / 100 : ""} className={input} />
              <input name={`pct${i}`} inputMode="decimal" placeholder="อัตรา %" defaultValue={current.schedule.tiers[i] ? current.schedule.tiers[i][1] / 100 : ""} className={input} />
            </div>
          ))}
          <input name="note" placeholder="หมายเหตุ (เช่น Kelvin อนุมัติเมื่อ…)" className={input} />
          <p className="text-xs text-slate-500">แก้ย้อนหลังไม่ได้ · วันเริ่มต้องเป็นพรุ่งนี้หรือหลังจากนั้น · ห้ามมีรางวัลตามจำนวนคนสมัคร (ชั้นเดียว)</p>
        </ActionForm>
      </section>

      <section className="mt-8">
        <h2 className="text-xl font-bold">คำสงวน (รหัสที่ห้ามใช้)</h2>
        <ActionForm action={reservedCodeAction} submit="เพิ่ม" className="mt-2 flex flex-wrap gap-2">
          <input name="code" required placeholder="เช่น LAZADA" maxLength={16} className={`${input} font-mono uppercase`} />
          <input name="reason" placeholder="เหตุผล (brand / misleading …)" maxLength={40} className={input} />
        </ActionForm>
      </section>
    </main>
  );
}
