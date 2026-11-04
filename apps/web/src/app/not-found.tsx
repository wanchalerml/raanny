import Link from "next/link";

// Our own 404 (Next's default uses inline styles, which the CSP blocks — FR-R50).
export default function NotFound() {
  return (
    <main className="mx-auto max-w-xl px-4 py-16">
      <h1 className="text-2xl font-bold">ไม่พบหน้านี้</h1>
      <p className="mt-3 text-slate-700">ลิงก์อาจพิมพ์ผิด หรือรหัสผู้แนะนำนี้ไม่ได้ใช้งานแล้ว</p>
      <Link href="/" className="mt-6 inline-block underline">กลับหน้าแรก</Link>
    </main>
  );
}
