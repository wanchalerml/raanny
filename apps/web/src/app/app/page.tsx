import Link from "next/link";
import { canSignUp, getMyPartner, listMyCodes, listMyLinks, myClickDaily, myCommission } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { lastDays } from "@/lib/server/landing-view";
import { BRAND } from "@/lib/brand";
import { baht } from "@/lib/stats";
import { onboardAction } from "./actions";

export default async function AppHome() {
  const { session, actor } = await requireViewer();
  const { DB } = await getEnv();
  if (actor.kind !== "partner") {
    return <p>บัญชีเจ้าหน้าที่ — ไปที่ <Link href="/admin" className="underline">หน้าเจ้าหน้าที่</Link></p>;
  }
  const partner = await getMyPartner(DB, actor);
  if (!partner) {
    if (!(await canSignUp(DB, actor, session.email))) {
      return (
        <section>
          <h1 className="text-2xl font-bold">โปรแกรมพาร์ทเนอร์ยังไม่เปิดรับสมัคร</h1>
          <p className="mt-3 text-slate-700">เราจะแจ้งเมื่อเปิดรับ ระหว่างนี้ใช้ Bisedd ได้ตามปกติที่ app.bisedd.com</p>
        </section>
      );
    }
    return (
      <section>
        <h1 className="text-2xl font-bold">สมัครเป็นพาร์ทเนอร์</h1>
        <div className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
          <p className="font-semibold">กติกาสั้น ๆ (ฉบับร่าง ยังไม่ผ่านนักกฎหมาย)</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>ได้ค่าคอมจากยอดซื้อ Token จริงของลูกค้าที่คุณแนะนำตรงเท่านั้น ชั้นเดียว ไม่มีค่าสมัคร ไม่มีรางวัลตามจำนวนคนสมัคร</li>
            <li>ทุกคลิปและโพสต์ต้องบอกว่าได้ค่าตอบแทน (ป้าย Paid partnership + เขียนหรือพูดในคลิป)</li>
            <li>ห้ามสัญญารายได้ ห้ามอ้างว่าเป็นพนักงาน Bisedd ห้ามสแปม</li>
            <li>{BRAND.noIncomeGuarantee}</li>
          </ul>
        </div>
        <ActionForm action={onboardAction} submit="สมัคร" className="mt-6 flex flex-col gap-4">
          <label className="flex flex-col gap-1">
            <span className="font-medium">ชื่อที่แสดงบนหน้าแนะนำ</span>
            <input name="displayName" required maxLength={40} defaultValue={session.displayName ?? ""} className="rounded-md border border-slate-300 px-3 py-2" />
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="font-medium">ประเภท</legend>
            <label className="flex items-center gap-2"><input type="radio" name="type" value="individual" defaultChecked /> บุคคลธรรมดา (ไทย)</label>
            <label className="flex items-center gap-2"><input type="radio" name="type" value="juristic" /> นิติบุคคล (ไทย)</label>
          </fieldset>
          <label className="flex items-start gap-2"><input type="checkbox" name="adult" className="mt-1" /> ฉันอายุ 20 ปีขึ้นไป</label>
          <label className="flex items-start gap-2"><input type="checkbox" name="agree" className="mt-1" /> ฉันยอมรับเงื่อนไขพาร์ทเนอร์และกติกาคำโฆษณาข้างบน</label>
        </ActionForm>
      </section>
    );
  }
  const { from, to } = lastDays(30);
  const [codes, links, daily, money] = await Promise.all([listMyCodes(DB, actor), listMyLinks(DB, actor), myClickDaily(DB, actor, from, to), myCommission(DB, actor)]);
  const clicks = daily.reduce((n, d) => n + d.clicks, 0);
  const unique = daily.reduce((n, d) => n + d.unique_clicks, 0);
  const primary = codes.find((c) => c.is_primary)?.code;
  return (
    <section>
      <h1 className="text-2xl font-bold">สวัสดี {partner.display_name}</h1>
      <dl className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">รหัสหลัก</dt><dd className="mt-1 font-mono text-xl font-bold">{primary}</dd></div>
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">ลิงก์</dt><dd className="mt-1 text-xl font-bold">{links.length}</dd></div>
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">คลิก 30 วัน</dt><dd className="mt-1 text-xl font-bold">{clicks}</dd></div>
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">ผู้ชมไม่ซ้ำ 30 วัน</dt><dd className="mt-1 text-xl font-bold">{unique}</dd></div>
      </dl>
      <h2 className="mt-8 text-xl font-bold">ค่าคอม</h2>
      <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">ยอดค่าคอมสะสม (บาท)</dt><dd className="mt-1 text-xl font-bold tabular-nums">{baht(money.balance_satang)}</dd></div>
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">รอทีมงานตรวจ (บาท)</dt><dd className="mt-1 text-xl font-bold tabular-nums">{baht(money.held_satang)}</dd></div>
        <div className="rounded-lg border border-slate-200 p-4"><dt className="text-sm text-slate-500">ยอดซื้อที่รอรวมให้ถึง {baht(money.min_satang)} (บาท)</dt><dd className="mt-1 text-xl font-bold tabular-nums">{baht(money.pool_satang)}</dd></div>
      </dl>
      {money.clawback_satang > 0 && <p className="mt-2 text-sm text-slate-600">หักคืนจากการคืนเงินแล้ว {baht(money.clawback_satang)} บาท</p>}
      {money.pool.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-medium">ยอดซื้อที่ยังรอรวม (ยอดรวมถึง {baht(money.min_satang)} บาทในวันไหนก็คิดค่าคอมทั้งก้อนวันนั้น)</p>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {money.pool.map((s, i) => (
              <li key={`${s.sale_date}-${i}`} className="flex justify-between py-1">
                <span>ซื้อ {s.sale_date}{s.is_self && " · ซื้อส่วนตัว"}</span>
                <span className="tabular-nums">{baht(s.amount_satang)} · หมดอายุหลังปิดยอด {s.last_close}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {money.runs.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-medium">ปิดยอดล่าสุด</p>
          <ul className="mt-2 divide-y divide-slate-100 text-sm">
            {money.runs.slice(0, 10).map((r) => (
              <li key={r.close_date} className="flex justify-between py-1">
                <span>{r.close_date} · ยอด {baht(r.pool_satang)} × {r.rate_bp / 100}%</span>
                <span className="tabular-nums">{baht(r.commission_satang)}{r.held && " · รอตรวจ"}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-6 text-sm text-slate-600">
        ปิดยอดทุกเที่ยงคืน: ยอดซื้อก่อน VAT ของลูกค้าที่คุณแนะนำ (รวมที่ซื้อเอง) ถึง 1,000 บาท คิดอัตราตามช่วงทั้งก้อน · ไม่ถึงยกไปรวมได้ 30 วัน
        · การโอนค่าคอมเปิดเมื่อยืนยันตัวตนและบัญชีธนาคาร · {BRAND.noIncomeGuarantee}
      </p>
      <Link href="/app/links" className="mt-6 inline-block rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white">ลิงก์และ QR</Link>
    </section>
  );
}
