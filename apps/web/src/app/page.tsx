import { BRAND } from "@/lib/brand";

// R0 placeholder. The partner programme is not open: nothing here may say it is (spec R6).
export default function Home() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <p className="text-sm font-semibold text-brand-700">{BRAND.providedBy}</p>
      <h1 className="mt-2 text-4xl font-bold">
        {BRAND.name} <span className="text-slate-500">({BRAND.nameTh})</span>
      </h1>
      <p className="mt-4 text-lg text-slate-700">
        คุณขายของ ให้ Bisedd ทำใบเสร็จ ใบกำกับภาษี และบัญชีให้อัตโนมัติ
      </p>
      <p className="mt-8 rounded-lg bg-brand-50 p-4 text-slate-700">
        โปรแกรมพาร์ทเนอร์ยังไม่เปิดรับสมัคร
      </p>
      <a
        href={BRAND.bisedd}
        className="mt-8 inline-block rounded-lg bg-brand-600 px-5 py-3 font-semibold text-white hover:bg-brand-700"
      >
        ไปที่ Bisedd
      </a>
    </main>
  );
}
