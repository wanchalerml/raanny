import Link from "next/link";
import { BRAND } from "@/lib/brand";
import { requireViewer } from "@/lib/server/session";

// FR-R44 platform guidelines · FR-R45 filming from the demo organization · FR-R46 rules. Plain text, no income talk.
export default async function GuidePage() {
  await requireViewer("/app/guide");
  const h2 = "text-xl font-bold";
  const li = "list-disc space-y-1 pl-5 text-sm text-slate-800";
  return (
    <section className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-bold">แนวทางและกติกา</h1>
        <p className="mt-1 text-sm text-slate-600">อ่านก่อนโพสต์ทุกครั้ง · ฝ่าฝืน = ทีมงานขอให้แก้ หรือระงับบัญชีพร้อมพักค่าคอมที่ยังไม่จ่าย · {BRAND.noIncomeGuarantee}</p>
      </div>

      <div>
        <h2 className={h2}>ต้องบอกทุกครั้งว่าได้ค่าตอบแทน</h2>
        <ul className={`${li} mt-2`}>
          <li>พูดหรือเขียนในคลิป/โพสต์ให้เห็นชัด เช่น &quot;ลิงก์นี้เป็นลิงก์พาร์ทเนอร์ ผมได้ค่าตอบแทนเมื่อมีการซื้อ&quot;</li>
          <li>เปิดป้ายของแพลตฟอร์มด้วยทุกครั้ง (ด้านล่าง) — ป้ายอย่างเดียวไม่พอ ต้องพูด/เขียนด้วย</li>
          <li>ถ้าคุณใช้ Bisedd เอง บอกได้ว่าใช้จริง แต่ห้ามแต่งเรื่องหรือแต่งตัวเลข</li>
        </ul>
      </div>

      <div>
        <h2 className={h2}>แต่ละแพลตฟอร์ม</h2>
        <div className="mt-2 grid gap-4 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200 p-4 text-sm">
            <p className="font-semibold">TikTok</p>
            <ul className={`${li} mt-1`}>
              <li>คลิปแนวตั้ง 15–60 วินาที เปิดด้วยปัญหาใน 3 วินาทีแรก</li>
              <li>ตอนโพสต์เปิด &quot;Content disclosure&quot; → &quot;Branded content&quot; (เนื้อหาโปรโมตแบรนด์อื่น)</li>
              <li>ใส่ลิงก์ที่ไบโอหรือคอมเมนต์ปักหมุด ใช้ลิงก์ต่อคลิปเพื่อดูสถิติแยกคลิป</li>
            </ul>
          </div>
          <div className="rounded-lg border border-slate-200 p-4 text-sm">
            <p className="font-semibold">YouTube</p>
            <ul className={`${li} mt-1`}>
              <li>Shorts 60 วินาที หรือวิดีโอสอน 8–10 นาที</li>
              <li>ติ๊ก &quot;มีการโปรโมตแบบชำระเงิน&quot; (Paid promotion) ในรายละเอียดวิดีโอ</li>
              <li>ใส่ลิงก์ในคำอธิบาย และบอกในคลิปว่าเป็นลิงก์พาร์ทเนอร์</li>
            </ul>
          </div>
          <div className="rounded-lg border border-slate-200 p-4 text-sm">
            <p className="font-semibold">Facebook / Instagram</p>
            <ul className={`${li} mt-1`}>
              <li>Reels แนวตั้ง หรือโพสต์รูป + ข้อความสั้น</li>
              <li>เปิดป้าย &quot;Paid partnership&quot; (เครื่องมือ Branded content) และแท็กเพจทางการเมื่อเปิดแล้ว</li>
              <li>โพสต์ในกลุ่มเฉพาะที่กฎกลุ่มอนุญาต ห้ามโพสต์ซ้ำหลายกลุ่ม</li>
            </ul>
          </div>
        </div>
      </div>

      <div>
        <h2 className={h2}>ถ่ายคลิปจากองค์กรตัวอย่าง</h2>
        <ul className={`${li} mt-2`}>
          <li>ใน Bisedd เปิด &quot;โหมดทดลอง / องค์กรตัวอย่าง&quot; ระบบสร้างข้อมูลสมมติให้ — ถ่ายหน้าจอได้เต็มที่</li>
          <li><b>ห้ามถ่ายหน้าจอที่มีข้อมูลจริง</b> ของคุณหรือลูกค้า (ชื่อ เลขผู้เสียภาษี ที่อยู่ ยอดเงิน อีเมล)</li>
          <li>ใช้ภาพหน้าจอและ B-roll ใน <Link href="/app/kit" className="underline">สื่อและสคริปต์</Link> ได้ ไม่ต้องถ่ายเอง</li>
        </ul>
      </div>

      <div>
        <h2 className={h2}>ห้ามทำ</h2>
        <ul className={`${li} mt-2`}>
          <li>ห้ามสัญญาหรือชวนเชื่อเรื่องรายได้ (เช่น &quot;รายได้เดือนละ…&quot;, &quot;ไม่ต้องทำอะไรก็ได้เงิน&quot;)</li>
          <li>ห้ามชวนคนมาเป็นพาร์ทเนอร์เพื่อรับผลตอบแทน — Raanny เป็นชั้นเดียว ได้ค่าคอมจากลูกค้าที่ซื้อจริงเท่านั้น</li>
          <li>ห้ามยิงโฆษณาด้วยคำค้น Bisedd / Raanny / ร้านนี้ ห้ามสแปม ห้ามรีวิวหรือบัญชีปลอม</li>
          <li>ห้ามอ้างว่าเป็นพนักงานหรือตัวแทนของ Bisedd</li>
          <li>ห้ามอ้างฟีเจอร์ที่ Bisedd ยังไม่มี (เช่น e-Tax by Email) — ไม่แน่ใจให้ถามทีมงาน</li>
          <li>ห้ามให้คำแนะนำภาษีแทนผู้ทำบัญชี ให้บอกผู้ชมตรวจกับผู้ทำบัญชีของตัวเอง</li>
        </ul>
      </div>
    </section>
  );
}
