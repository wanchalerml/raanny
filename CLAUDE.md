# Raanny (ร้านนี้) — raanny.bisedd.com

แพลตฟอร์มพาร์ทเนอร์ "ให้บริการโดย Bisedd" (บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด / RREVX): สมาชิกพาร์ทเนอร์ รหัสแนะนำ ลิงก์/QR สถิติ
ค่าคอมขั้นบันไดรายวัน และเครื่องมือทำคลิป · สินค้าและบริการ (ซื้อ Token, ใบกำกับภาษี, 50 ทวิ) อยู่ที่ Bisedd
Spec อยู่ที่ `docs/SPEC.md` (FR-Rnn, สัญญาเชื่อมต่อ IC-nn) — อ่านก่อนเริ่มงานทุกครั้ง · ส่งต่องาน: `docs/handover-brand.md` · chat id `brand`

แยกจาก Bisedd: คนละ repo (`wanchalerml/bisedd`), คนละ Supabase project, คนละ Worker · เชื่อมกันตามสัญญา IC-01…IC-11 เท่านั้น
ห้ามแก้โค้ดใน repo bisedd (งานแชท bisedd-backend) · เปลี่ยนสัญญาต้องตกลงสองแชท + Kelvin อนุมัติ

## กติกา

1. `supabase/migrations/` เป็น source of truth ห้ามแก้ไฟล์ที่ commit แล้ว — สร้าง migration ใหม่ + test ใน `test/` (เพิ่มชื่อไฟล์ใน `test/tests.list`) · ห้ามมีคำว่า drop ในไฟล์ migration (แม้ในคอมเมนต์)
2. เงินเป็น `bigint` สตางค์เสมอ ห้าม float · วันที่ใช้เวลา Asia/Bangkok (`bkk_date()`)
3. กฎคำนวณค่าคอมอยู่ใน `packages/commission-core` เป็นฟังก์ชันบริสุทธิ์ + unit test และ SQL ต้องให้ผลตรงกัน
4. เงิน/สถานะ/ค่าตั้งเปลี่ยนผ่านฟังก์ชัน SQL security definer เท่านั้น ทุกครั้งลง `audit_log` · เงินออกทุกรอบต้องมีคนอนุมัติ
5. **ชั้นเดียว** (พ.ร.บ.ขายตรงฯ ม.19): ไม่มีค่าคอมจากลูกค้าของลูกค้า ค่าสมัคร หรือรางวัล/อันดับตามจำนวนคนสมัคร
6. **ห้ามสัญญารายได้** ทุกหน้า/อีเมล/สคริปต์ · หน้าที่พูดถึงค่าคอมมี "ไม่มีการรับประกันรายได้" · ทุกหน้าบอก "ให้บริการโดย Bisedd"
7. ห้ามอ่าน/เขียน/ลบคุกกี้ `bisedd_*` · คุกกี้ของ Raanny ใช้ `__Host-` · CSP เข้มแบบ nonce (`src/proxy.ts`) ไม่มีสคริปต์/ฟอนต์/iframe ภายนอก · ห้ามแสดง HTML ที่ผู้ใช้เขียน
8. Secret อยู่ใน `.env.local` / Supabase secrets / Cloudflare secrets เท่านั้น ห้าม commit · อัปเดต `.env.example` เมื่อเพิ่มตัวแปร
9. อ้างรหัส FR-Rnn / IC-nn ใน commit message และชื่อ test
10. สเปกไม่ชัด อย่าเดา — จดใน `docs/QUESTIONS.md` + หน้างานค้าง (id `brand-<nn>`) แล้วทำส่วนอื่นต่อ
11. ต้องขอ Kelvin ก่อน: สร้างสิ่งที่มีค่าใช้จ่าย, merge, deploy, apply migration บน prod, จ่ายเงิน · ห้ามกรอก/ทวน secret ห้ามสร้างบัญชี · ไม่ทำงานโพสต์ Facebook
12. งานหลายขั้นตอนอยู่ใน "แผนงาน Bisedd" (collection `plans`, doc `brand-raanly`) อัปเดตทุกครั้งที่ขั้นเปลี่ยน

## Stack และคำสั่ง

pnpm monorepo: `apps/web` (Next.js 16 App Router + Tailwind 4 บน Cloudflare Workers ผ่าน OpenNext) · `supabase/` (migrations) · `packages/*`

| งาน | คำสั่ง |
| --- | --- |
| ติดตั้ง | `pnpm install` |
| Lint / typecheck / unit test / build | `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm build` |
| Bundle Workers / ลองแบบ production | `pnpm --filter @raanny/web build:cf` · `preview:cf` |
| SQL tests บน PostgreSQL 16 เปล่า (ห้ามรันด้วย root) | `pnpm test:db` |
| SQL tests บน Supabase local (Docker) | `supabase db start && test/run_tests_supabase.sh` |
| ตรวจ schema | `supabase db lint --level warning --fail-on warning` |

`patches/@opennextjs__cloudflare@1.20.9.patch` (เหมือน Bisedd) แก้ให้ OpenNext รู้จัก `preview-props.json` ของ Next 16.4 — ลบได้เมื่อ OpenNext แก้เอง
CI (`.github/workflows/ci.yml`) รันทุก push เข้า main และ PR ยกเว้นแก้แค่ `docs/**` หรือ `*.md`

## วิธีทำงาน

ทำทีละ milestone ตาม `docs/SPEC.md` (R0 → R6) จบแต่ละ milestone รันทดสอบทั้งหมด สรุปผลเทียบเกณฑ์ผ่านใน `docs/milestones/Rn.md` แล้วหยุดรอ Kelvin ตรวจ
