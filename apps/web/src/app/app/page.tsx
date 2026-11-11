import Link from "next/link";
import { canSignUp, getMyPartner, listMyCodes, listMyLinks, myClickDaily, myCommission, myFunnel } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { dailySeries, Funnel, Ring, Sparkline } from "@/components/charts";
import { CopyButton } from "@/components/copy-button";
import { partnerUrl } from "@/lib/share";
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
          <span className="eyebrow"><span className="eyebrow-dot" />Raanny Partner</span>
          <h1 className="mt-4 text-3xl font-bold">โปรแกรมพาร์ทเนอร์<span className="text-gradient">ยังไม่เปิดรับสมัคร</span></h1>
          <p className="mt-3 text-slate-700">เราจะแจ้งเมื่อเปิดรับ ระหว่างนี้ใช้ Bisedd ได้ตามปกติที่ app.bisedd.com</p>
        </section>
      );
    }
    return (
      <section className="mx-auto max-w-2xl">
        <span className="eyebrow"><span className="eyebrow-dot" />Raanny Partner</span>
        <h1 className="mt-4 text-3xl font-bold">สมัครเป็น<span className="text-gradient">พาร์ทเนอร์</span></h1>
        <div className="glass mt-6 p-5 text-sm text-slate-700">
          <p className="font-semibold">กติกาสั้น ๆ (ฉบับร่าง ยังไม่ผ่านนักกฎหมาย)</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>ได้ค่าคอมจากยอดซื้อ Token จริงของลูกค้าที่คุณแนะนำตรงเท่านั้น ชั้นเดียว ไม่มีค่าสมัคร ไม่มีรางวัลตามจำนวนคนสมัคร</li>
            <li>ทุกคลิปและโพสต์ต้องบอกว่าได้ค่าตอบแทน (ป้าย Paid partnership + เขียนหรือพูดในคลิป)</li>
            <li>ห้ามสัญญารายได้ ห้ามอ้างว่าเป็นพนักงาน Bisedd ห้ามสแปม</li>
            <li>{BRAND.noIncomeGuarantee}</li>
          </ul>
        </div>
        <ActionForm action={onboardAction} submit="สมัคร" className="glass mt-6 flex flex-col gap-4 p-5">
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
  const env = await getEnv();
  const [codes, links, daily, money, funnel] = await Promise.all([
    listMyCodes(DB, actor), listMyLinks(DB, actor), myClickDaily(DB, actor, from, to), myCommission(DB, actor), myFunnel(DB, actor, from, to),
  ]);
  const clicks = daily.reduce((n, d) => n + d.clicks, 0);
  const unique = daily.reduce((n, d) => n + d.unique_clicks, 0);
  const signups = funnel.reduce((n, r) => n + r.signups, 0);
  const firsts = funnel.reduce((n, r) => n + r.first_purchases, 0);
  const sales = funnel.reduce((n, r) => n + r.sales_satang - r.refunds_satang, 0);
  const series = dailySeries(daily.map((d) => ({ day: d.day, value: d.unique_clicks })), from, to);
  const primary = codes.find((c) => c.is_primary)?.code ?? "";
  const url = primary ? partnerUrl(env.APP_URL, primary) : "";
  const poolShare = money.min_satang > 0 ? money.pool_satang / money.min_satang : 0;
  return (
    <section className="flex flex-col gap-6">
      <div className="glow-card rise overflow-hidden p-6 sm:p-8">
        <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr] lg:items-end">
          <div>
            <span className="eyebrow"><span className="eyebrow-dot" />Partner Studio · 30 วันล่าสุด</span>
            <h1 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl">สวัสดี <span className="text-gradient">{partner.display_name}</span></h1>
            <p className="mt-2 text-sm text-slate-600">รหัสแนะนำของคุณ</p>
            <p className="mt-1 font-mono text-4xl font-extrabold tracking-[0.12em] text-slate-900 sm:text-5xl">{primary}</p>
            {url && (
              <div className="mt-4 flex flex-wrap items-center gap-2">
                <code className="max-w-full truncate rounded-lg border border-white/10 bg-black/30 px-3 py-1.5 text-xs text-slate-700">{url}</code>
                <CopyButton text={url} label="คัดลอกลิงก์" />
              </div>
            )}
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/app/links" className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm pointer-coarse:py-3 font-semibold text-white">+ ลิงก์ใหม่สำหรับคลิป</Link>
              <Link href="/app/kit" className="rounded-xl border border-white/10 px-5 py-2.5 text-sm pointer-coarse:py-3 font-semibold text-slate-800 hover:border-white/25">สื่อและสคริปต์</Link>
            </div>
          </div>
          <div className="rounded-2xl border border-white/5 bg-black/20 p-4">
            <div className="flex items-baseline justify-between">
              <p className="text-xs text-slate-500">ผู้ชมไม่ซ้ำต่อวัน</p>
              <p className="text-xs text-slate-500">{from.slice(5)} → {to.slice(5)}</p>
            </div>
            <p className="mt-1 text-3xl font-bold tabular-nums">{unique.toLocaleString("th-TH")}</p>
            <Sparkline values={series} label={`ผู้ชมไม่ซ้ำ 30 วัน รวม ${unique}`} />
          </div>
        </div>
      </div>

      <dl className="rise rise-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="kpi"><dt>คลิก 30 วัน</dt><dd>{clicks.toLocaleString("th-TH")}</dd></div>
        <div className="kpi"><dt>สมัคร Bisedd</dt><dd>{signups.toLocaleString("th-TH")}</dd></div>
        <div className="kpi"><dt>ซื้อครั้งแรก</dt><dd>{firsts.toLocaleString("th-TH")}</dd></div>
        <div className="kpi"><dt>ลิงก์ที่ใช้อยู่</dt><dd>{links.length}</dd></div>
      </dl>

      <div className="rise rise-3 grid gap-6 lg:grid-cols-2">
        <div className="glass p-5">
          <div className="flex items-baseline justify-between">
            <h2 className="text-lg font-bold">เส้นทางลูกค้า</h2>
            <Link href="/app/stats" className="text-xs text-slate-500 underline">ดูสถิติทั้งหมด</Link>
          </div>
          <div className="mt-4">
            <Funnel steps={[
              { label: "คลิก (ไม่ซ้ำ)", value: unique },
              { label: "สมัคร Bisedd", value: signups },
              { label: "ซื้อครั้งแรก", value: firsts, hint: `ยอดซื้อสุทธิ ${baht(sales)} บาท (ก่อน VAT)` },
            ]} />
          </div>
        </div>
        <div className="glass p-5">
          <h2 className="text-lg font-bold">ค่าคอม</h2>
          <dl className="mt-4 grid grid-cols-2 gap-3">
            <div className="kpi"><dt>ยอดค่าคอมสะสม (บาท)</dt><dd>{baht(money.balance_satang)}</dd></div>
            <div className="kpi"><dt>รอทีมงานตรวจ (บาท)</dt><dd>{baht(money.held_satang)}</dd></div>
          </dl>
          <div className="mt-4 flex items-center gap-4 rounded-xl border border-white/5 bg-black/20 p-3">
            <Ring value={poolShare} label={`ยอดซื้อที่รอรวม ${Math.round(poolShare * 100)}% ของ ${baht(money.min_satang)} บาท`} />
            <div className="text-sm">
              <p className="text-slate-700">ยอดซื้อที่รอรวม <b className="tabular-nums text-slate-900">{baht(money.pool_satang)}</b> / {baht(money.min_satang)} บาท</p>
              <p className="mt-0.5 text-xs text-slate-500">ถึงวันไหนคิดค่าคอมทั้งก้อนวันนั้น · ไม่ถึงยกไปรวมได้ 30 วัน</p>
            </div>
          </div>
          {money.clawback_satang > 0 && <p className="mt-2 text-xs text-slate-500">หักคืนจากการคืนเงินแล้ว {baht(money.clawback_satang)} บาท</p>}
          <Link href="/app/earnings" className="mt-4 inline-block text-xs text-slate-500 underline">ค่าคอมและการโอน</Link>
        </div>
      </div>

      {(money.pool.length > 0 || money.runs.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {money.pool.length > 0 && (
            <div className="glass p-5">
              <p className="text-sm font-semibold">ยอดซื้อที่ยังรอรวม</p>
              <ul className="mt-2 divide-y divide-white/5 text-sm">
                {money.pool.map((s, i) => (
                  <li key={`${s.sale_date}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2">
                    <span className="whitespace-nowrap text-slate-700">ซื้อ {s.sale_date}{s.is_self && " · ซื้อส่วนตัว"}</span>
                    <span className="whitespace-nowrap tabular-nums">{baht(s.amount_satang)} <span className="text-xs text-slate-500">· หมดอายุหลังปิดยอด {s.last_close}</span></span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {money.runs.length > 0 && (
            <div className="glass p-5">
              <p className="text-sm font-semibold">ปิดยอดล่าสุด</p>
              <ul className="mt-2 divide-y divide-white/5 text-sm">
                {money.runs.slice(0, 10).map((r) => (
                  <li key={r.close_date} className="flex justify-between py-2">
                    <span className="text-slate-700">{r.close_date} · ยอด {baht(r.pool_satang)} × {r.rate_bp / 100}%</span>
                    <span className="tabular-nums font-semibold">{baht(r.commission_satang)}{r.held && <span className="ml-1 text-xs font-normal text-amber-800">รอตรวจ</span>}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      <p className="text-xs leading-relaxed text-slate-500">
        ปิดยอดทุกเที่ยงคืน: ยอดซื้อก่อน VAT ของลูกค้าที่คุณแนะนำ (รวมที่ซื้อเอง) ถึง 1,000 บาท คิดอัตราตามช่วงทั้งก้อน · ไม่ถึงยกไปรวมได้ 30 วัน
        · การโอนค่าคอมเปิดเมื่อยืนยันตัวตนและบัญชีธนาคาร · ตัวเลขเป็นผลที่ผ่านมา ไม่ใช่การคาดการณ์ · {BRAND.noIncomeGuarantee}
      </p>
    </section>
  );
}
