import { BRAND } from "@/lib/brand";

// The partner programme is not open: nothing here may say it is (spec R6). No income claims (rule 6).
export default function Home() {
  return (
    <main className="mx-auto max-w-5xl px-4 pt-20 pb-10">
      <div className="rise flex items-center gap-2.5">
        <span className="logo-mark" aria-hidden>R</span>
        <span className="text-lg font-bold tracking-tight">{BRAND.name}</span>
        <span className="text-slate-500">({BRAND.nameTh})</span>
      </div>
      <p className="eyebrow rise mt-10"><span className="eyebrow-dot" />{BRAND.providedBy}</p>
      <h1 className="rise rise-2 mt-5 max-w-3xl text-4xl font-extrabold leading-[1.1] tracking-tight sm:text-6xl">
        ขายของให้เต็มที่<br /><span className="text-gradient">ใบเสร็จ ใบกำกับภาษี และบัญชี</span><br />ปล่อยให้ Bisedd ทำ
      </h1>
      <p className="rise rise-3 mt-6 max-w-xl text-lg text-slate-600">เงินเข้าผ่าน Stripe หรือพร้อมเพย์ ระบบออกเอกสารให้เองทันที พร้อมรายงานภาษีทุกเดือน</p>
      <div className="rise rise-3 mt-10 flex flex-wrap items-center gap-4">
        <a href={BRAND.bisedd} className="rounded-xl bg-brand-600 px-6 py-3 font-semibold text-white">ไปที่ Bisedd</a>
        <span className="rounded-xl border border-white/10 px-5 py-3 text-sm text-slate-600">โปรแกรมพาร์ทเนอร์ยังไม่เปิดรับสมัคร</span>
      </div>
      <div className="mt-20 grid gap-4 sm:grid-cols-3">
        {[
          ["ออกเอกสารอัตโนมัติ", "ใบเสร็จ / ใบกำกับภาษี / ใบลดหนี้ ทันทีที่เงินเข้า"],
          ["ภาษีพร้อมยื่น", "รายงานภาษีขาย ภาษีซื้อ และหัก ณ ที่จ่าย ทุกเดือน"],
          ["เริ่มฟรี", "30 Token ต่อเดือน (1 Token = 1 เอกสาร)"],
        ].map(([t, d]) => (
          <div key={t} className="glass p-5">
            <p className="font-semibold text-slate-900">{t}</p>
            <p className="mt-1 text-sm text-slate-600">{d}</p>
          </div>
        ))}
      </div>
    </main>
  );
}
