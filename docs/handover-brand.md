# ส่งต่องาน: Raanny (ร้านนี้) — แพลตฟอร์มพาร์ทเนอร์ "ให้บริการโดย Bisedd" — chat id `brand`

> ย้ายมาจาก `wanchalerml/bisedd` branch `claude/wonderful-wright-thhjdi` (`docs/handover-brand.md`) 3 พ.ย. 2569 · ไฟล์นี้เป็นแหล่งจริง
> ชื่อแบรนด์เปลี่ยนจาก Raanly เป็น **Raanny** (อ่านว่า ร้านนี้) โดเมน `raanny.bisedd.com` (Kelvin 3 พ.ย.)

## 1) งานนี้คืออะไร
- แพลตฟอร์มแยกจาก bisedd.com (repo นี้, D1 `raanny` + R2 `raanny-files`, Worker `raanny-web` + `raanny-api` บนบัญชี Cloudflare เดียวกับ Bisedd แผนฟรี) สำหรับแบรนด์การตลาด "ให้บริการโดย Bisedd"
- สมาชิกพาร์ทเนอร์ + รหัสแนะนำ/ลิงก์/QR + สถิติ + ค่าคอมขั้นบันไดรายวัน + เครื่องมือทำคลิป · สินค้า/บริการ (Token, ใบกำกับ, 50 ทวิ) อยู่ที่ Bisedd ในนาม RREVX
- ไม่ใช่งานแชทนี้: แก้โค้ด repo bisedd (แชท bisedd-backend `session_01K7uRKp2jzMGjXK74KPC7Wk`) · โพสต์ Facebook (ห้าม)

## 2) สถานะ (13 พ.ย. 2569 — แชท raanny dev session_01PtNUjoJze1ZNiYEUyvznZ4)
- **เว็บจริง** https://raanny.bisedd.com · D1 `raanny` `044deb5f-b00b-4001-8096-ff5a327a5691` (**migration 0001–0009 ครบ** — `/api/healthz` `schema.latest = 0009`, `missing = []`, `recorded = 0009`) · R2 `raanny-files` · Workers Builds `raanny-web` (root `/apps/web`) + `raanny-api` (root `/apps/api`) deploy เองทุก push main · CI เขียวทุก merge · **ไม่มี branch ค้าง** · main `7966d84` (UI Aurora) ← `7a3c44c` (คำตอบ KOOL, 0009)
- **UI Aurora ขึ้นจริง 6 พ.ย. ~15:55 UTC** (build ของ `7966d84` ไม่ขึ้น ขึ้นพร้อม push ถัดไป `9bd6f7d`) · ตรวจจากภายนอก: หน้าแรกมี `logo-mark` · ถ้า merge แล้วเว็บไม่เปลี่ยน ให้ดู Cloudflare → `raanny-web` → Builds
- **โค้ด R0–R5 ขึ้นจริงครบ** (`docs/milestones/R0.md … R5.md`) · test 119 (commission-core 14 · db 69 · web 19 · api 17)
  - R1 ผ่าน · R2 เชื่อม Bisedd (ทดสอบร่วมถูกข้าม) · R3 ปิดยอดคืนแรกผ่าน 6 พ.ย.
  - R4 ส่วน 1 **ผ่านของจริง 5–6 พ.ย.:** Kelvin ส่งบัตร + บัญชีกสิกรไทยจริง (R2 → เข้ารหัส → D1) และอนุมัติที่ `/admin/review` → KELVIN "ยืนยันแล้ว · บุคคล" · `RAANNY_DATA_KEY` ใส่ทั้ง raanny-web และ raanny-api แล้ว · ไม่ต้องรูปหน้าสมุด (0008) · อ่านรูปบัตรแล้วกรอกให้ (Workers AI)
  - R4 ส่วน 2 รอบจ่าย: B2 ฝั่ง Bisedd ขึ้นแล้ว (wanchalerml/bisedd#167) + `b2-compat` (`3f42855`) · กติกาจ่ายตามคำตอบ KOOL (0009): ค่าคอมโอนได้ 30 วันหลังวันปิดยอด (ปรับยอดทันที) · ขั้นต่ำ 500 บาท · จด VAT = + VAT ต่อใบกำกับภาษีของพาร์ทเนอร์ (แนบ ภ.พ.20) · ผูกลูกค้า 12 เดือน · พาร์ทเนอร์ < 7 วันพักที่ 10,000 บาท · **เกณฑ์ผ่าน R4 ยังรอ brand-26**
  - R5 สื่อและแอดมิน: brand-27 ปิดแล้ว
  - UI "Aurora" (6 พ.ย., Kelvin สั่ง "ปรับหน้าตา UI แบบล้ำๆ สำหรับนักการตลาด"): ธีมมืดไล่สี ทั้งเว็บ (`globals.css` แปลงสเกล slate/amber/red/green ให้พื้นมืด จึงไม่ต้องแก้ทีละหน้า) · กราฟ SVG (`components/charts.tsx`) ไม่มีสคริปต์/inline style เพราะ CSP nonce · ตรวจใน Chromium ทุกหน้าพาร์ทเนอร์ + แอดมิน 7 หน้า กับ D1 จำลอง (`wrangler dev` หลัง `build:cf`, seed session ด้วย sha256 ของ token)
- **ops:** `/api/healthz` (ไม่ต้องล็อกอิน) = `schema` (ตาราง/คอลัมน์/CHECK ที่รันจริง) + `jobs` · cron ทำทุกขั้นแม้ขั้นก่อนล้ม
- **บทเรียน:** หลังทุก #apply ตรวจ `/api/healthz` ก่อน merge (`net.http_get` บน Supabase rrevx แล้วอ่าน `net._http_response`) · migration ที่สร้างตารางใหม่ (0008, 0009) วางใน D1 Console ทั้งไฟล์ครั้งเดียว · หลัง merge ตรวจว่าเว็บขึ้นจริงด้วย (หน้า/CSS) ไม่ใช่แค่ CI
- สเปก: `docs/SPEC.md` + `docs/SPEC-D1.md` · คำถาม: `docs/QUESTIONS.md`
- ตัดสินแล้ว: คิดค่าคอมทั้งยอด · ยกไปรวมภายใน 30 วันทีละยอด · รวมยอดซื้อส่วนตัว (= ค่านายหน้า) · พักจ่าย ≥ 10,000 บาท และ ≥ 5 เท่าค่าเฉลี่ย 30 วัน · Google เท่านั้น · กติกาการจ่ายเป็นของ Raanny (หัวข้อ 4) · คำตอบ KOOL 5 พ.ย. (brand-06/07/08/09/13/14/15/21/22/24) ตาม `docs/QUESTIONS.md`

## 3) งานค้าง / รอ Kelvin
- หน้างานค้าง https://claude.ai/artifact/38DSNke8yvnGcQETHjHJUA (`chat == "brand"`) · แผนงาน https://claude.ai/artifact/1vwRdNWazsQyHfFAKvvD5q doc `brand-raanly`
- **brand-26 M0 = เกณฑ์ผ่าน R4 (Kelvin 6 พ.ย. "ข้ามไปก่อน"):** อีเมล Google ของผู้อนุมัติจ่ายที่ไม่ใช่ Kelvin → KOOL วาง `INSERT INTO staff_roles … 'payout_approver'` + `audit_log` ใน D1 Console · Kelvin เพิ่มรายการปรับยอดทดสอบ ≥ 500 บาทที่ `/admin/partners` → รอบ 06:00 → Bisedd คำนวณภาษี → อนุมัติ → โอนจริง → บันทึกโอนแล้ว → 50 ทวิ
- **M1 ฐานหลายโปรแกรมขึ้นจริง 7 พ.ย. 2569 (brand-30/32 ปิด):** 0010 บน D1 (Kelvin Execute 00:19, KOOL ตรวจ) → merge main `53e2649` · CI เขียว · `/api/healthz` latest `0010` missing `[]` · หน้า `/p/<รหัส>` รุ่นใหม่ขึ้นแล้ว · `POST /api/v1/events` ตอบ 503 not_configured จนกว่าจะตั้ง `PROGRAM_SECRET_<SLUG>` · โปรแกรมอื่นยัง draft ทั้งหมด (เปิดใน M3) · รายละเอียด `docs/milestones/M1.md` · Q-M1-1–4 ใช้ค่าที่เสนอ (brand-33)
- **M2 ขึ้นจริง 7 พ.ย. 2569 (brand-34/35):** RAANNY-B3 Kelvin อนุมัติ · ฝั่ง Bisedd #b3-ready (bisedd#181, 0112; cars-tokens + cars-rental ผูกร้าน ให้เช่ารถยนต์) · Raanny 0011 บน D1 (KOOL) → merge main `7bed4df` · healthz latest `0011` missing `[]` · `/api/v1/events` ลายเซ็นผิด = 401 · payment.* ของโปรแกรมอื่น → conversion, คืนเงินหักคืนตามสัดส่วน (`docs/milestones/M2.md`) · **M3 เริ่ม 7 พ.ย.: Kelvin เปิด cars-tokens (active) + KELVIN เข้าร่วมแล้ว** (ตรวจจากภายนอก: `/p/KELVIN` มีการ์ด RRevX Cars → rrevx.com/owner) · ค่าคอม 20% ก่อน VAT เข้าเองเมื่อ Bisedd ส่ง payment ที่มี ref/rclk · rrevx.com ต้องส่ง `program` + `referral` ตอนสร้าง Pay API session (งานแชท cars ถ้ายังไม่ทำ) · delivery / tsf-* รอ Kelvin บอกร้านใน Bisedd
- **#ux-all ขึ้นจริง 11 พ.ย. 2569 (KOOL สเปก rrevx `docs/cowork/ux-all-platforms.md` แถว 8):** main `ec43f84` (squash `ux-all`, Kelvin อนุมัติ) · ไม่เลื่อนแนวนอน · กดได้ ≥ 44 px บนจอสัมผัส · ช่องกรอก ≥ 16 px · ปุ่มฟอร์มยาวติดล่างจอ · เงาบอกเลื่อนได้ · **e2e `responsive` (Playwright) 23 หน้า × 7 ขนาด รันใน CI ทุกครั้ง** (`apps/web/e2e/`, `pnpm --filter @raanny/web e2e` หลัง `build:cf`) · หน้าใหม่ต้องเพิ่มใน `PAGES` ของ spec · ตรวจเว็บจริง: CSS มี `--scroll-cover` · ยังไม่ได้ลองมือถือจริง (brand-37) · รายละเอียด `docs/milestones/UX-ALL.md` · **แก้ตามหลัง 12 พ.ย. (main `7cd6698`, Kelvin อนุมัติ):** `min-width: 44px` บนลิงก์/ปุ่มทำให้เมนูพาร์ทเนอร์ถูกบีบจนข้อความทับกันที่ 360–1024 px → เอาออก ใช้ padding · e2e เช็กข้อความล้นปุ่มด้วย · **บทเรียน:** ห้าม min-width กับของที่อยู่ในแถว flex · test ที่ใช้วันที่ตายตัวต้องตั้งเวลาปลอม (`vi.useFakeTimers({ toFake: ["Date"] })`) เพราะ cron ใช้ max(นาฬิกาจริง, เวลาที่ตั้ง) — ล้มมาแล้ว 2 ตัวเมื่อ 11–12 พ.ย.
- **brand-36 ปิด 11 พ.ย.: rrevx.com ส่งแล้ว** — listing-pay (rrevx, v8 deploy 11 พ.ย. 08:57 UTC) ใส่ `program: cars-tokens` + `referral {code, click_id, customer_ref}` ทุกการซื้อ Units/Token (ถ้า Bisedd ปฏิเสธ program/referral จะซื้อต่อแบบไม่มี program) · `/owner` เก็บ `?ref=&rclk=` 30 วัน (คุกกี้ `rx_raanny`) · ข้อมูล Bisedd: การซื้อ Token ทั้ง 6 รายการตั้งแต่ 6 พ.ย. มี program + code + click + customer_ref (ทั้งหมดของ KELVIN เอง) · รายการ 6 พ.ย. ส่ง `payment.succeeded` เข้า Raanny ได้ 200 · ~2,500 รายการที่ไม่มี program เป็นของร้านอื่น ไม่ใช่การซื้อ Token (ตรวจครั้งแรกของผมนับผิดกลุ่ม) · 2 รายการ 7 พ.ย. 11:25 UTC (bisedd-backend ตอบ 11 พ.ย.): 745cb50a = ขายจริง (ใบขาย dd623a7b) ส่งเข้า Raanny เองตอนผู้ทำบัญชีออกเลข · c8f99173 = อีเมลซ้ำของการโอนเดียวกัน Kelvin ให้ถือเป็นทดสอบ ไม่นับค่าคอม — **ถ้า conversion `py_a4994b20faca408b8a7843eff0fc8837` (cars-tokens) โผล่ใน Raanny ให้ยกเลิกที่ /admin/conversions** (Bisedd แจ้ง Kelvin ห้ามออกเลขใบ a4994b20) · **#ic12-live (bisedd#291, 0178 ขึ้น prod 11 พ.ย. 23:18):** program event (payment.succeeded / referral.attributed) ส่งตอนเงินเข้า `receipt_no` = null ได้ — Raanny ไม่ใช้ receipt_no · การจับคู่เงินที่ถูกแก้ภายหลังมาเป็น payment.refunded ของ payment_ref เดิมเท่านั้น → Raanny หักคืนตามสัดส่วน · ค่าคอมโปรแกรมพักตาม `programs.hold_days` (cars-tokens = NULL → `payout_hold_days` 30 วัน) ห้ามตั้ง hold_days = 0 ให้โปรแกรมที่รับเงิน PromptPay · เกณฑ์ผ่าน M3 cars-tokens = มีคนอื่น (ไม่ใช่เจ้าของรหัส) ซื้อจริงผ่านลิงก์พาร์ทเนอร์
- brand-28 (Q-R4-1) ปิด 7 พ.ย.: Kelvin "ย้ายไปใช้แผนเดียวกันทั้งหมดเลยที่ raanny" = ทุกพาร์ทเนอร์กติกาเดียวกัน (ผูก 12 เดือน) ไม่มีสิทธิ์พิเศษสำนักงานบัญชี
- brand-09 ฝั่ง Bisedd: ลูกค้า 1 รายได้โปรแกรมเดียว ก่อนเปิดแนะนำเพื่อน 1 ธ.ค. (งานแชท bisedd-backend)
- R6 เปิดทดลอง: หลังนักกฎหมาย (brand-10) + /terms /privacy ฉบับใหม่ · ก่อนนั้น `partner_signup` = staff_only
- งานของ Kelvin อื่น: brand-01 เครื่องหมายการค้า · 02 @raanny โซเชียล · 11 เพจทางการ · Q-D1–D3
- ปิดแล้ว: brand-03…09, 12…25, 27, 29, 31

## 4) การตัดสินใจของ Kelvin (3 พ.ย. 2569) + กฎห้ามทำ
- **Kelvin 5 พ.ย. (ในแชท Bisedd backend): "เงื่อนไขการจ่าย Token ค่าคอมทั้งหมด ใช้เงื่อนไขจากฝั่ง raanny"** → กติกาค่าคอมทั้งหมด (ขั้นบันได ยกยอด 30 รอบ clawback พักจ่าย ยืนยันตัวตน) เป็นของ Raanny ที่เดียว · Bisedd (B2 คู่ R4) รับคำสั่งจ่าย IC-05 ตามยอดที่ Raanny ส่ง แล้วทำแค่ ลงค่าใช้จ่าย RREVX + หัก ณ ที่จ่าย + ออก 50 ทวิ + ส่ง `payout.wht_issued` (IC-06) · ตรวจแค่ความถูกต้องของคำสั่ง (คีย์/ลายเซ็น กันซ้ำ จำนวน > 0 ข้อมูลผู้รับครบ) · Q6/Q8/brand-06/brand-10 ตัดสินในสเปก Raanny
- **5 พ.ย. 2569 11:39: เข้าสู่ระบบด้วย Google เท่านั้น** (ไม่ใช้ LINE) · OAuth client "Raanny Web" โปรเจกต์ Google Cloud `bisedd` · secret ของ Worker ต้องเป็น Runtime Secret
- แบรนด์การตลาดใหม่ + "ให้บริการโดย Bisedd" · พัฒนา platform แยกกัน · ระบบสมาชิก มีรหัสแนะนำ
- **ชื่อแบรนด์ Raanny ใช้ subdomain บน bisedd.com** (เสนอ `raanny.bisedd.com`) — ยังเป็นแพลตฟอร์มแยก (repo/D1/Worker ของตัวเอง) แค่ผูกโดเมน
- คุกกี้: Bisedd ตั้ง `bisedd_src` และ `bisedd_in` ที่ `.bisedd.com` (ดู `apps/web/src/lib/signup-source.ts` `sourceCookieDomain`) เบราว์เซอร์จะส่งมาที่ Raanny ด้วย → **ห้ามอ่าน/เขียน/ลบคุกกี้ `bisedd_*`** · คุกกี้ของ Raanny ตั้งแบบ host-only (ไม่ใส่ domain) · คุกกี้เข้าสู่ระบบของ Bisedd เป็น host-only ของ app.bisedd.com
- ส่งรหัสพาร์ทเนอร์เข้า Bisedd ทางพารามิเตอร์ในลิงก์ (เช่น `app.bisedd.com/login?ref=<รหัส>&utm_source=raanny`) ให้ Bisedd บันทึกเอง ไม่ใช้คุกกี้ข้าม subdomain
- raanny.bisedd.com กับ app.bisedd.com เป็น same-site: ห้ามแสดง HTML ที่ผู้ใช้เขียนเอง ตั้ง CSP เข้ม ไม่ฝังสคริปต์ภายนอกที่ไม่จำเป็น
- ค่าคอมขั้นบันไดจากยอดรายวันของลูกค้าที่แนะนำ: 1,000 บาท = 5% ... 10,000 บาทขึ้นไป = 25% ให้ระบบเสนอช่วง (ที่เสนอ: 1,000–2,499.99 5% · 2,500–4,999.99 10% · 5,000–7,499.99 15% · 7,500–9,999.99 20% · ≥10,000 25%) · ยอด = เงินที่จ่ายจริงก่อน VAT หลังส่วนลด ไม่นับ Token ฟรี ไม่นับการซื้อของพาร์ทเนอร์เอง
- **สรุปยอดเที่ยงคืน (เวลาไทย) จ่ายค่าคอมวันถัดไป**
- **ยอดต่ำกว่า 1,000 บาท เก็บสะสมไม่หมดอายุ วันไหนสะสมถึง 1,000 คำนวณทั้งก้อนแล้วจ่าย** (ตัวอย่าง: 390 + 390 + 990 = 1,770 → 5% = 88.50)
- ค่าคอมซ้ำ: ทุกการซื้อซ้ำ/เติมอัตโนมัติของลูกค้าที่แนะนำนับเข้ายอดพาร์ทเนอร์ ลูกค้าผูกกับพาร์ทเนอร์ตั้งแต่ซื้อครั้งแรก
- ข้อมูลเทรนด์จากร้านใน Bisedd ใช้ได้เฉพาะร้านที่เลือกเข้าร่วม
- **ชั้นเดียวเท่านั้น** (พ.ร.บ.ขายตรงฯ ม.19): ห้ามค่าคอมจากลูกค้าของลูกค้า ห้ามค่าสมัคร ห้ามรางวัลตามจำนวนคนสมัคร อันดับ/รางวัล (ถ้ามี) คิดจากยอดซื้อจริงเท่านั้น
- **ห้ามสัญญารายได้** ในหน้าเว็บ อีเมล โฆษณา และสื่อของพาร์ทเนอร์ ("รวยตอนหลับ", "รายได้ X บาท/เดือน") · ผลลัพธ์แสดงจากข้อมูลจริงที่ยินยอม รวมค่ากลางและคนที่ขาดทุน · ทุกหน้าที่พูดถึงรายได้: "ไม่มีการรับประกันรายได้"
- พาร์ทเนอร์ต้องบอกว่าได้ค่าตอบแทน (ป้าย Paid partnership + เขียน/พูดในคลิป)
- Token ใช้ได้เฉพาะบริการ Bisedd โอน/แลกเงินไม่ได้ · ค่าคอมจ่ายเป็นเงินโอนเท่านั้น ไม่จ่ายเป็น Token · แพลตฟอร์มไม่ถือเงินของลูกค้าหรือพาร์ทเนอร์แทนใคร
- เงินออก (โอนค่าคอม) ต้องมีคนอนุมัติทุกรอบ จนกว่า Kelvin จะสั่งเป็นอย่างอื่น
- ทุกหน้าบอกชัดว่าให้บริการโดย Bisedd (RREVX) · /terms และ /privacy ในนาม RREVX ผู้ควบคุมข้อมูลเดียวกัน
- เงินเป็น bigint สตางค์ · วันที่เวลาไทย · กฎคำนวณค่าคอมเป็นฟังก์ชันบริสุทธิ์ + unit test
- ห้ามกรอก/ทวน password, API key, secret, token, เลขบัตร ห้ามสร้างบัญชี — Kelvin ใส่เอง
- ต้องขอยืนยันในแชทก่อน: สร้าง repo/project ที่มีค่าใช้จ่าย, merge/deploy, apply migration บน prod, จ่ายเงิน, ยอมรับเงื่อนไข
- กติกา Kelvin 28 ต.ค.: งานหลายขั้นตอนต้องมีใน artifact "แผนงาน Bisedd" https://claude.ai/artifact/1vwRdNWazsQyHfFAKvvD5q (collection `plans`) และอัปเดตทุกครั้งที่ขั้นเปลี่ยน

## 5) ข้อมูลอ้างอิง
- ส่วนที่ต้องสร้าง (ข้อเสนอ ให้แชทนี้ทำสเปกละเอียด): สมัคร/เข้าสู่ระบบ (อีเมล, Google, LINE) · โปรไฟล์ + ยืนยันตัวตน + บัญชีธนาคารชื่อตรงก่อนจ่ายครั้งแรก · รหัสแนะนำ (ตั้งเองได้) + ลิงก์ย่อยต่อคลิป `/p/<รหัส>/<คลิป>` + QR + การ์ดแชร์ · หน้าสถิติ คลิก → สมัคร → ซื้อ → ค่าคอม แยกตามคลิป/แพลตฟอร์ม · ยอดสะสม/รอจ่าย/จ่ายแล้ว + 50 ทวิ · ชุดวัตถุดิบทำคลิป + สคริปต์ที่ตรวจแล้ว · แนวทาง TikTok/YouTube/Facebook · หน้า landing ของแบรนด์
- **สัญญาเชื่อมต่อกับ Bisedd (ต้องตกลงกับแชท bisedd-backend ก่อนสร้าง):**
  1. ลิงก์แบรนด์ → หน้าสมัคร/ทดลองของ Bisedd พร้อมรหัสพาร์ทเนอร์ (Bisedd มีคุกกี้ `bisedd_src` → `organizations.signup_source` และตารางแนะนำเพื่อนอยู่แล้ว)
  2. Bisedd ส่ง webhook ที่ลงลายเซ็นมาที่แพลตฟอร์มแบรนด์: สมัครพร้อมรหัส, ซื้อแพ็กสำเร็จ (ยอดก่อน VAT, เวลาจ่าย, ช่องทาง), คืนเงิน/ข้อโต้แย้ง — Bisedd มีระบบ webhook (ลงลายเซ็น, ส่งซ้ำ) ของ Pay API ให้ต่อยอด
  3. การจ่ายค่าคอมและภาษี: RREVX เป็นผู้จ่าย · หัก ณ ที่จ่าย (บุคคลธรรมดา ม.40(2)/ม.50(1) ภ.ง.ด.1, นิติบุคคล ภ.ง.ด.53, ต่างประเทศ ม.70 ภ.ง.ด.54) และ 50 ทวิ — เสนอให้ใช้ระบบค่าใช้จ่าย/50 ทวิ ที่มีใน Bisedd (องค์กร RREVX) ผ่าน API แทนการเขียนใหม่ · ผู้ทำบัญชียืนยันอัตรา
- สรุปกฎหมาย (ยังไม่ใช่ความเห็นนักกฎหมาย): ขายตรงฯ ม.19 · ตลาดแบบตรง (สคบ.) · พ.ร.บ.คุ้มครองผู้บริโภค · PDPA · พ.ร.บ.ระบบการชำระเงิน · พ.ร.ก.สินทรัพย์ดิจิทัล · เครื่องหมายการค้า ม.7 (คำบรรยายสินค้าจดยาก จดคู่โลโก้) · MOU สคบ. คุมรีวิวอินฟลูเอนเซอร์ 10 ก.ย. 2569 — ตารางเต็มในเอกสารแผน
- หน้าติดตามงานทุกแชท: https://claude.ai/artifact/38DSNke8yvnGcQETHjHJUA (chat id `brand`, id รายการ `brand-<nn>`)
- Stack (4 พ.ย.): pnpm, Next.js App Router บน Cloudflare Workers (OpenNext) + Worker TypeScript เปล่า `raanny-api`, D1 + R2 + Cron Triggers, migrations ใน `migrations/` + test บน D1 ของ Miniflare 4 — ไม่มี Supabase

## 6) วิธีที่ใช้ได้ / ใช้ไม่ได้ (จากแชท bisedd-backend)
- 4 พ.ย.: แชทนี้เปิด developers.cloudflare.com / supabase.com ไม่ได้ (DNS ถูกบล็อก) → ดูเอกสาร Supabase ผ่าน `search_docs`, Cloudflare ผ่าน WebSearch · Claude Docs export ส่งกลับ inline เมื่อไฟล์เล็ก (ใช้ไม่ได้กับ shell) · Miniflare 5.x alpha ที่มากับ wrangler 4.149 เปลี่ยน API ตัวเลือก → test ใช้ miniflare 4.20260730.0
- proxy ของแชทบล็อก `*.supabase.co`, `bisedd.com`, การตรวจโดเมน (RDAP) และบางเว็บ เช่น legardy.com
- GitHub ผ่าน GitHub MCP (ไม่มี `gh`) · Supabase ผ่าน Supabase MCP · apply_migration ที่มีคำว่า drop (แม้ในคอมเมนต์) จะถูกยกเลิก (ไม่เกี่ยวกับ Raanny แล้ว)
- คำนวณเงินด้วยสตางค์จำนวนเต็ม: ช่วงค่าคอม `[[0,500],[250000,1000],[500000,1500],[750000,2000],[1000000,2500]]` (สตางค์, basis points) ขั้นต่ำ 100000 สตางค์ · ตรวจแล้ว: 2,490 → 124.50 (ทั้งยอด/ตามช่วง), 6,990 → 1,048.50 / 673.50, 9,999 → 1,999.80 / 1,249.80, 10,000 → 2,500 / 1,250, 20,000 → 5,000 / 3,750
- 5 พ.ย. (แชทเลขา): **apply migration บน D1 จริง** ไม่มี wrangler token ในแชท → ใช้หน้า Console ของ D1 ใน Chrome: ตัดคอมเมนต์ `--` ให้เป็นบรรทัดเดียว (ช่องเป็น input บรรทัดเดียว คอมเมนต์จะกินส่วนที่เหลือ) ทดสอบกับ sqlite ในเครื่องก่อน → ตั้งค่าด้วย native setter ใน javascript_tool แล้วกด Enter → ต่อท้ายด้วย `CREATE TABLE IF NOT EXISTS d1_migrations(...)` + `INSERT INTO d1_migrations (name) VALUES ('00NN_….sql')` · ผลหลายคำสั่งไม่แสดงตาราง → เช็กด้วย SELECT แยก · migration ใหม่ต้องขอ Kelvin ก่อนเหมือนเดิม
- 5 พ.ย.: secret ของ Worker ใส่ที่ Settings › **Runtime variables and secrets** › Add variable แล้ว **ติ๊ก Secret** · ใส่ใน Builds › Variables (build-time) หรือเป็น Variable ธรรมดา = ใช้ไม่ได้/ถูก wrangler deploy เขียนทับ · ตรวจเว็บจริงจากแชท: `net.http_get` บน Supabase rrevx (`lqqkbvnceaicqsrmmrku`) แล้วอ่าน `net._http_response`

## 7) M1 ฐานหลายโปรแกรม — คำสั่งสำหรับแชท Raanny dev (Kelvin อนุมัติแผน 6 พ.ย. 2569 02:09 · KOOL เขียน)

แผนเต็ม (Kelvin อนุมัติ): https://claude.ai/artifact/VNsTTh5iDZ9RFfpdBbdkWo · ร่างสัญญา Merchant Agreement + สัญญารับทำแพลตฟอร์ม + ข้อความ /terms `2026-12-draft` (ข้อ 6 ด้านล่าง): https://claude.ai/artifact/8xkx1aBXVPGpNmJ35YWt9q (รอทนาย) · **0009 apply บน D1 แล้ว 6 พ.ย. 16:02** (KOOL ตรวจ: files 10→10 · tax_invoice cols 4 · settings 5 · d1_migrations ถึง 0009 · healthz recorded 0009) → รอ Kelvin อนุมัติ merge kool-answers แล้ว migration ของ M1 = 0010+ · แผนงานเลขา doc `raanny-network` · งานค้าง secretary-60 / brand-30
**เริ่มได้เมื่อ M0 จบ** (brand-26 รอบจ่ายแรกโอนจริง + 50 ทวิ) — ห้ามแตะ `ledger_entries`/รอบจ่ายระหว่างรอบจ่ายแรกยังไม่ปิด · ทำบน branch `m1-programs` รอ Kelvin merge · apply migration บน prod ต้องขอ Kelvin ตามกติกาเดิม

เป้าหมาย: Raanny รองรับหลาย "โปรแกรม" (ผู้ขาย) ในระบบเดียว โดย Bisedd เป็นโปรแกรมที่ 1 และทุกอย่างที่ทำงานอยู่ตอนนี้ต้องทำงานเหมือนเดิมหลัง migrate

1. **Migration `00NN_programs.sql`** (เลขต่อจาก migration ล่าสุดใน repo — 0009 ถูกใช้โดย brand-29 แล้ว) (STRICT ทุกตาราง · เงินสตางค์ · เวลา ms UTC)
   - `programs` — `id TEXT PK` (slug เช่น `bisedd`, `cars-tokens`, `cars-rental`, `delivery`, `tsf-stars`, `tsf-sponsor`, `dinotrak`, `platform-build`, ภายนอก = `ext-<slug>`), `name`, `owner_kind` (`internal`|`external`), `merchant_id` (NULL = ภายใน; ภายนอกชี้ `merchants` ใน M4), `landing_url` (ปลายทางที่ลิงก์ส่งไป รองรับ `{code}` `{rclk}` `{campaign}`), `source_kind` (`bisedd_webhook`|`webhook`|`manual`), `rule_json` (ดูข้อ 3), `attribution_days` (ค่าเริ่ม 30; platform-build 90), `bind_months` (NULL = ไม่จำกัด), `hold_days` (วันพักก่อนจ่าย ค่าเริ่ม 0; ภายนอกใช้ 14), `cap_json` (เพดานต่อคน/เดือน ถ้ามี), `terms_version`, `status` (`draft`|`active`|`paused`), `created_at`, `updated_at`
   - `program_enrollments` — `(partner_id, program_id)` PK, `status` (`pending`|`approved`|`rejected`|`suspended`), `accepted_terms_version`, `accepted_at`, `approved_by`, `created_at` · โปรแกรมภายในอนุมัติอัตโนมัติเมื่อพาร์ทเนอร์ `verified` และกดยอมรับข้อความของโปรแกรม
   - เพิ่มคอลัมน์ `program_id TEXT NOT NULL DEFAULT 'bisedd'` ใน `sales` (หรือตารางยอดที่ใช้อยู่), `ledger_entries`, `clicks`, `links` (ลิงก์หนึ่งเส้น = หนึ่งโปรแกรม) · index ตาม (partner_id, program_id, day)
   - seed แถว `programs` ให้ `bisedd` (rule = ขั้นบันไดชุดปัจจุบันจาก `tier_schedules`) + enrollment ให้พาร์ทเนอร์ที่มีอยู่ทุกคน · ข้อมูลเดิมทั้งหมดได้ `program_id='bisedd'` จาก DEFAULT · ทดสอบ migrate ด้วย sqlite กับ 0001–0008 ก่อน (วิธีเดิมของ KOOL) + test ใน `packages/db/test`
2. **ลิงก์/การ์ด/QR (FR-R13–R17 ขยาย):** หน้า `/app/links` เลือกโปรแกรมตอนสร้างลิงก์ · `/p/<รหัส>/<ชื่อ>` อ่าน `program_id` ของลิงก์แล้ว redirect ไป `landing_url` ของโปรแกรมพร้อม `ref`/`rclk`/utm · `/p/<รหัส>` (ไม่มีชื่อ) = หน้ารวมที่แสดงปุ่มต่อโปรแกรมที่พาร์ทเนอร์ enrolled · ข้อความ "ผู้แนะนำได้รับค่าตอบแทน" + "ไม่มีการรับประกันรายได้" + ชื่อผู้ขายของโปรแกรมนั้นทุกหน้า
3. **commission-core รับชุดกติกา** (`rule_json`) 3 แบบ เป็นฟังก์ชันบริสุทธิ์ + unit test ทุกแบบ ผลของ `bisedd` ต้องตรง test เดิม 13 ข้อ:
   - `tiered` = ของเดิม (ขั้นบันได + ยกยอด 30 วัน + ปิดยอดรายวัน)
   - `percent` = `{bp, min_payout_satang?}` ต่อยอดทันที (ยอดไม่ถึงขั้นต่ำโอนยกไปรวมรอบหน้า ไม่หมดอายุ)
   - `fixed` = `{amount_satang, per: 'conversion'|'first_order', split?: [{on:'deposit', bp:5000},{on:'delivery', bp:5000}]}` (platform-build จ่าย 2 งวด)
   - คืนเงิน/clawback ใช้อัตราของรายการเดิมทุกแบบ · `hold_days` = วันที่รายการเข้า ledger แต่ยังไม่เข้ารอบจ่าย
4. **Partner API รุ่น 2 (`api_version: "2026-12"`)** เพิ่มเติมจาก IC-03 (ของเดิมยังรับได้ ถือเป็น program=`bisedd`):
   - ซอง `{id, type, program, created_at, api_version, livemode, data}` · `program` ต้องตรงกับแถวใน `programs` ไม่งั้น 400 + log
   - type ใหม่ `conversion` `{conversion_ref, customer_ref, code, click_id?, kind: 'lead'|'signup'|'tutorial'|'order', amount_satang, occurred_at}` · `conversion.reversed` `{conversion_ref, reason}`
   - endpoint `POST /api/v1/events` รับได้ 2 ทาง: `Bisedd-Signature` (secret เดิม) และ `Raanny-Signature` ต่อโปรแกรม (`programs.webhook_secret_ref` → secret ใน env `PROGRAM_SECRET_<SLUG>` ห้ามเก็บค่าใน D1) · กันซ้ำด้วย `id` · โหมดทดสอบ: `livemode=false` ลงตาราง `test_events` ไม่เข้า ledger
   - แอดมิน `/admin/conversions`: ปุ่ม "ยืนยัน conversion ด้วยมือ" (เลือกโปรแกรม พาร์ทเนอร์ ยอด ชนิด) สำหรับ `source_kind='manual'` (cars-rental, platform-build) ลง `audit_log`
5. **รอบจ่าย:** รวมยอดคงเหลือทุกโปรแกรมของพาร์ทเนอร์เป็นรายการเดียวต่อวัน (IC-05 item เดียว) · `/app/earnings` แยกยอดต่อโปรแกรม · รายการ `hold_days` ยังไม่ครบไม่เข้ารอบ
6. **เอกสาร:** เพิ่มหัวข้อ "หลายโปรแกรม" ใน `docs/SPEC.md` เป็น FR-R60+ และ IC-12 (ซอง v2) · `docs/QUESTIONS.md` ถ้าสเปกไม่ชัด (id `brand-<nn>`) · อัปเดตไฟล์นี้หัวข้อ 2
7. **เกณฑ์ผ่าน M1:** `pnpm lint/typecheck/test` ผ่าน · ปิดยอดคืนหนึ่งบน D1 ในเครื่องให้ผลเท่าเดิมสำหรับ `bisedd` · event v2 ของโปรแกรม `cars-tokens` (percent 2000bp) + `dinotrak` (fixed ฿20) + `platform-build` (fixed split) เข้า ledger ถูกโปรแกรม · event ซ้ำไม่นับซ้ำ · ลิงก์ของโปรแกรม cars ไป `https://rrevx.com/owner?ref={code}&rclk={rclk}` (ปลายทางจริงยืนยันกับแชท cars ตอน M3)
8. รายงานกลับ: `#m1-ready` ในแชทเลขา พร้อมหมายเลข branch/PR + ผล test · สิ่งที่ต้องรอแชทอื่น (Bisedd ใส่ `program` ใน event = M2) เขียนลงหน้างานค้าง chat `brand`

ห้าม: เปลี่ยนสัญญา IC-01…IC-11 ที่ Bisedd ใช้อยู่ (เพิ่มได้ ลบ/เปลี่ยนไม่ได้) · เก็บ secret ใน D1 · เปิด `partner_signup` ให้คนทั่วไป · จ่ายอัตโนมัติ · ชั้นสอง/ค่าสมัคร/รางวัลตามจำนวนคนชวน (CLAUDE.md ข้อ 5–6)
