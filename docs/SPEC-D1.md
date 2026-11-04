<!-- ฉบับแก้ของ docs/SPEC.md: Raanny บน Cloudflare แผนฟรีทั้งหมด · Kelvin อนุมัติ 4 พ.ย. 2569 (brand-18)
     ฉบับเต็ม: แท็บ "ฉบับแก้: Cloudflare ฟรี" ใน https://claude.ai/artifact/XXJLrd5ym4Ldof4zqUuCFT#0e8f6fbe-8507
     ข้อในไฟล์นี้แทนข้อเดียวกันใน SPEC.md · ข้ออื่นของ SPEC.md และสัญญา IC-01…IC-11 ใช้ตามเดิม -->

# ฉบับแก้: Raanny บน Cloudflare แผนฟรีทั้งหมด

ตัด Supabase ออกทั้งหมด ใช้บริการฟรีของ Cloudflare บัญชีเดียวกับ Bisedd · URL ในสัญญากับ Bisedd ไม่เปลี่ยน

| เดิม (Supabase) | ใหม่ (Cloudflare ฟรี) |
| --- | --- |
| Postgres + RLS | D1 (SQLite) + ชั้นสิทธิ์ในโค้ด `packages/db` |
| Supabase Auth | ล็อกอิน Google + LINE ที่สร้างเอง · อีเมลรอ Q-D1 |
| ฟังก์ชัน SQL security definer | ฟังก์ชัน TypeScript ใน `packages/db` + D1 `batch()` |
| pg_cron | Cron Triggers ของ `raanny-api` + ตาราง `jobs` |
| Storage / Vault | R2 ส่วนตัวผ่าน Worker · Worker secrets + AES-GCM |
| PG16 / Docker SQL tests | `wrangler d1 migrations` + vitest บน D1 ของ Miniflare 4 |

## โครงระบบ

| ส่วน | ทำอะไร |
| --- | --- |
| `apps/web` → Worker `raanny-web` (OpenNext) | หน้าเว็บทั้งหมด · `raanny.bisedd.com/*` |
| `apps/api` → Worker `raanny-api` (TypeScript เปล่า) | IC-02, IC-03, IC-04, cron, ไฟล์ R2 ตามสิทธิ์ · `raanny.bisedd.com/api/*` |
| D1 `raanny` · R2 `raanny-files` | ฐานข้อมูล · ไฟล์ส่วนตัว (bind ทั้งสอง Worker) |
| `packages/db` · `packages/commission-core` | ทุกคำสั่งฐานข้อมูล + สิทธิ์ · กฎค่าคอม (โค้ดคำนวณที่เดียว) |

## ข้อกำหนดที่แทนของเดิม

- **FR-R01a** OIDC authorization code + PKCE กับ Google (`openid email profile`) และ LINE Login · `state`/`nonce` ใน `oauth_states` อายุ 10 นาที ใช้ครั้งเดียว · ตรวจ id_token (JWKS, iss, aud, exp, nonce)
- **FR-R01b** `users` (provider + provider_sub ไม่ซ้ำ, email เฉพาะที่ provider ยืนยัน) · ไม่เก็บ access/refresh token
- **FR-R01c** คุกกี้ `__Host-raanny_session` (HttpOnly, Secure, SameSite=Lax) = สุ่ม 32 ไบต์ · DB เก็บ SHA-256 · 30 วัน ต่ออายุเมื่อเหลือ < 15 วัน · ออกจากระบบทุกเครื่องได้
- **FR-R01d** เปลี่ยนข้อมูลด้วย POST + Origin = `https://raanny.bisedd.com` เท่านั้น
- **FR-R01e** จำกัดเริ่มล็อกอิน 20 ครั้ง/10 นาที/IP (hash) · `sign_in_events` เก็บ 1 ปี
- **FR-R01f** เจ้าหน้าที่เข้าด้วย Google เท่านั้น อีเมลต้องอยู่ใน `staff_roles` · เซสชัน 12 ชม.
- **FR-R54a** เฉพาะ `packages/db` เรียก D1 (`scripts/check-db-access.mjs` ใน `pnpm lint`)
- **FR-R54b** ทุกฟังก์ชันรับ `actor` (partner / staff / system / bisedd) · partner_id มาจาก actor เท่านั้น
- **FR-R54c** การเปลี่ยนเงิน/สถานะ/ค่าตั้ง + แถว `audit_log` อยู่ใน `batch()` เดียว
- **FR-R54d** SQL ใช้ค่าผูกเสมอ · หน้าแอดมินตรวจบทบาทฝั่งเซิร์ฟเวอร์
- **FR-R54e** ทุกฟังก์ชันอ่านมี test ว่าคนอื่นมองไม่เห็น · ทุกฟังก์ชันเขียนมี test ว่า actor ผิดถูกปฏิเสธ
- **FR-R60** Cron `*/5 * * * *` (webhook + `jobs`) และ `10 17 * * *` (00:10 เวลาไทย: ดึงเทียบ IC-04 แล้วสร้างงานปิดยอด)
- **FR-R61** `jobs` ทำไม่เกิน 20 งาน/รอบ · ล้ม 3 ครั้ง = `dead` + แจ้งแอดมิน · รอบจ่ายสร้างเมื่อปิดยอดครบ
- **FR-R62** webhook: ตรวจลายเซ็น → `inbound_events` → ตอบ 200 → ประมวลผลใน cron ถัดไป
- **FR-R63** ไฟล์ยืนยันตัวตนใน R2 ส่วนตัว ผ่าน `raanny-api` ที่ตรวจสิทธิ์ทุกครั้ง · JPG/PNG/PDF ≤ 5 MB · ลง audit (แทน FR-R09)
- **FR-R64** เลขบัญชีธนาคาร/เลขประจำตัวเข้ารหัส AES-256-GCM ด้วย `RAANNY_DATA_KEY` + รุ่นคีย์ · เลขผู้เสียภาษีเก็บ HMAC ด้วย `RAANNY_TAXID_HMAC_KEY`
- **FR-R65** D1 Time Travel + ทุกคืนส่งออกตารางเงินเป็น JSON ลง R2 เก็บ 90 วัน
- **FR-R28** เดิม (SQL ต้องตรง commission-core) ตัดออก · **FR-R52** คุกกี้เดียวของ Raanny = `__Host-raanny_session` · **FR-R55** ผู้ให้บริการใน /privacy = Cloudflare, Google, LINE

## D1

ทุกตาราง `STRICT` · เงิน `INTEGER` สตางค์ ห้าม `REAL` · เวลา `INTEGER` มิลลิวินาที UTC · วันที่ไทยจาก `bkkDate()` เก็บ `TEXT 'YYYY-MM-DD'` (SQL: `date(ts/1000,'unixepoch','+7 hours')`) · ไม่มี transaction แบบเปิดค้าง → ใช้ `batch()` + เงื่อนไขใน `WHERE` + `UNIQUE` · ปิดยอดทีละพาร์ทเนอร์ใน `batch()` เดียว ปิดซ้ำได้

## ขีดจำกัดแผนฟรี (ค้นเว็บ 4 พ.ย. 2569 — ยังต้องตรวจใน dashboard, Q-D2)

| บริการ | แผนฟรี | จุดที่ควรเริ่มจ่าย |
| --- | --- | --- |
| Workers CPU | 10 ms ต่อครั้ง | หน้าล้มเพราะ CPU เกินบ่อย → Workers Paid $5/เดือน |
| Workers คำขอ | ~100,000/วัน (ทั้งบัญชี) | เกิน ~70% ต่อเนื่อง |
| ขนาด Worker | 3 MB บีบอัด (ยังยืนยันไม่ได้) | CI เตือนที่ 2.7 MB ล้มที่ 3 MB |
| D1 | 500 MB/ฐาน · อ่าน 5 ล้าน/วัน · เขียน 100,000 แถว/วัน | คลิกเกิน ~30,000/วัน |
| R2 | 10 GB | เกิน 8 GB |

เขียน D1 เกิน 70,000 แถวในวัน → หยุดบันทึกคลิกรายครั้ง เก็บโควตาให้งานเงิน + แจ้งแอดมิน · ถึงจุดที่ควรจ่าย แชทแจ้ง Kelvin ไม่อัปเกรดเอง

## คำถาม

| ข้อ | คำถาม | ค่าเริ่มต้น |
| --- | --- | --- |
| Q-D1 | ล็อกอินด้วยอีเมล: ใช้บริการส่งอีเมลไหน หรือไม่มี | ไม่มี — Google + LINE |
| Q-D2 | ตัวเลขแผนฟรีตรง dashboard ไหม (3 MB, จำนวน Cron Trigger, วันกู้คืน Time Travel) | ตามตาราง |
| Q-D3 | R2 ต้องผูกบัตรก่อนเปิดใช้ไหม | ใช้ R2 · ถ้าไม่ได้ เลื่อนการยืนยันตัวตน (R4) |
