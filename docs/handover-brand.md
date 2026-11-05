# ส่งต่องาน: Raanny (ร้านนี้) — แพลตฟอร์มพาร์ทเนอร์ "ให้บริการโดย Bisedd" — chat id `brand`

> ย้ายมาจาก `wanchalerml/bisedd` branch `claude/wonderful-wright-thhjdi` (`docs/handover-brand.md`) 3 พ.ย. 2569 · ไฟล์นี้เป็นแหล่งจริง
> ชื่อแบรนด์เปลี่ยนจาก Raanly เป็น **Raanny** (อ่านว่า ร้านนี้) โดเมน `raanny.bisedd.com` (Kelvin 3 พ.ย.)

## 1) งานนี้คืออะไร
- แพลตฟอร์มแยกจาก bisedd.com (repo นี้, D1 `raanny` + R2 `raanny-files`, Worker `raanny-web` + `raanny-api` บนบัญชี Cloudflare เดียวกับ Bisedd แผนฟรี) สำหรับแบรนด์การตลาด "ให้บริการโดย Bisedd"
- สมาชิกพาร์ทเนอร์ + รหัสแนะนำ/ลิงก์/QR + สถิติ + ค่าคอมขั้นบันไดรายวัน + เครื่องมือทำคลิป · สินค้า/บริการ (Token, ใบกำกับ, 50 ทวิ) อยู่ที่ Bisedd ในนาม RREVX
- ไม่ใช่งานแชทนี้: แก้โค้ด repo bisedd (แชท bisedd-backend `session_01K7uRKp2jzMGjXK74KPC7Wk`) · โพสต์ Facebook (ห้าม)

## 2) สถานะ (5 พ.ย. 2569 ค่ำ — แชท raanny dev session_01PtNUjoJze1ZNiYEUyvznZ4)
- **เว็บจริง** https://raanny.bisedd.com · D1 `raanny` `044deb5f-b00b-4001-8096-ff5a327a5691` (**migration 0001–0007 ครบ** — `/api/healthz` `schema.latest = 0007`, `missing = []`) · R2 `raanny-files` · Workers Builds `raanny-web` (root `/apps/web`) + `raanny-api` (root `/apps/api`) deploy เองทุก push main · CI เขียวทุก merge · **ไม่มี branch ค้าง** · main ล่าสุด `02dbc94`
- **โค้ด R0–R5 ขึ้นจริงครบ** (รายละเอียด + ผลทดสอบ `docs/milestones/R0.md … R5.md`) · test 107 (commission-core 13 · db 61 · web 19 · api 14)
  - R1 ผ่าน: ล็อกอิน Google เท่านั้น · พาร์ทเนอร์ทดสอบ "HashBX Official" (Kelvin) รหัสหลัก `KELVIN` (LSB85W ใช้ได้) · คลิกจริงจากมือถือนับได้
  - R2 เชื่อม Bisedd (IC-02/03/04) · Secret 3 ตัวของ raanny-api ใส่แล้ว (lookup/webhook ตรวจจากภายนอกแล้ว · partner API key รู้ผลจากตรวจทาน 00:10) · **ทดสอบร่วมกับ Bisedd ถูกข้าม** (Kelvin) · `count_test_sales` = false แล้ว (ในไฟล์ 0004) · `include_test` ฝั่ง Bisedd อาจยังเปิด (แจ้งแชท bisedd-backend แล้ว)
  - R3 ค่าคอม: ปิดยอด 00:10 ไทยทุกคืน · **คืนแรก 6 พ.ย. 00:10** (ตั้งเวลาตรวจ send_later `trig_0149yECX9q2Cu6vsiqjtGbmT` 17:40 UTC ผูกแชทนี้ — ถ้าย้ายแชท: get_trigger → send_later ใหม่ → delete ของเดิม)
  - R4 ส่วน 1 ยืนยันตัวตน + บัญชีธนาคาร: Secret `RAANNY_DATA_KEY` + `RAANNY_TAXID_HMAC_KEY` ของ raanny-web ใส่แล้ว (deploy c68d8c02) · `/app/verify` เปิดได้ · **ยังไม่เคยส่งเอกสาร/อัปโหลด R2 จริง**
  - R4 ส่วน 2 รอบจ่าย: โค้ดขึ้นแล้ว · **ค้างที่ "รอ Bisedd คำนวณภาษี" จนกว่า B2 ฝั่ง Bisedd มี** (ส่งรูปแบบ IC-05/06 ให้แชท bisedd-backend แล้ว) · Q8 ยังไม่ตอบ → พาร์ทเนอร์จด VAT ไม่เข้ารอบจ่าย
  - R5 สื่อและแอดมิน: สคริปต์ร่าง 4 ชิ้นรอ Kelvin ตรวจ/เผยแพร่ · ยังไม่มีไฟล์ในคลัง
- **ops:** `/api/healthz` (ไม่ต้องล็อกอิน) = `schema` (migration ที่รันจริง) + `jobs` (ปิดยอดล่าสุด/วันที่ยังไม่ปิด/ตรวจทานล่าสุด/inbox ค้าง-ล้ม/รอบจ่ายเปิด — ไม่มีชื่อหรือยอดเงิน) · cron ทำทุกขั้นแม้ขั้นก่อนล้ม (error อยู่ใน log ของ Worker)
- **บทเรียน 5 พ.ย.:** Kelvin แจ้ง #apply แต่ 0004/0005 รันจริงทีหลัง (20:17) และ 0006/0007 รันทีหลังอีก → /app error ช่วงหนึ่ง · **หลังทุก #apply ให้ตรวจ `/api/healthz` ก่อน merge** (`net.http_get` บน Supabase rrevx แล้วอ่าน `net._http_response`)
- สเปก: `docs/SPEC.md` (Kelvin อนุมัติ 3 พ.ย., Claude Doc https://claude.ai/artifact/XXJLrd5ym4Ldof4zqUuCFT) + ฉบับแก้ Cloudflare ฟรี `docs/SPEC-D1.md` (4 พ.ย.) · ฝั่ง Bisedd: wanchalerml/bisedd#150 (0086, `partner_config.enabled` + `include_test` เปิดโดยแชท bisedd-backend 5 พ.ย.)
- ตัดสินแล้ว: คิดค่าคอม**ทั้งยอด** · ยอดไม่ถึง 1,000 ยกไปรวม**ภายใน 30 วัน นับทีละยอด** · **รวมยอดซื้อส่วนตัว** · พักจ่าย ≥ 10,000 บาท และ ≥ 5 เท่าค่าเฉลี่ย 30 วัน (Q-R3-1 รอว่าเฉลี่ยของอะไร) · Google เท่านั้น · กติกาการจ่ายเป็นของ Raanny (หัวข้อ 4)

## 3) งานค้าง / รอ Kelvin
- หน้างานค้าง https://claude.ai/artifact/38DSNke8yvnGcQETHjHJUA (`chat == "brand"`) · แผนงาน https://claude.ai/artifact/1vwRdNWazsQyHfFAKvvD5q doc `brand-raanly`
- **ขั้นถัดไปของแต่ละ milestone:**
  - brand-25 R4 ส่วน 1: Kelvin ส่งเอกสารจริงที่ `/app/verify` → อนุมัติที่ `/admin/review` (ทดสอบอัปโหลด R2 จริงครั้งแรก)
  - brand-26 R4 ส่วน 2 (เกณฑ์ผ่าน R4): แชท bisedd-backend ทำ B2 · Secret `RAANNY_DATA_KEY` ของ **raanny-api** (= ค่าของ raanny-web) · ผู้อนุมัติจ่าย `payout_approver` ที่ไม่ใช่ Kelvin · โอนจริง 1 ครั้งให้ Kelvin + 50 ทวิ ถูกต้อง · Vault `raanny_taxid_hmac_key` ฝั่ง Bisedd = `RAANNY_TAXID_HMAC_KEY`
  - brand-27 R5: ตรวจ/เผยแพร่สคริปต์ร่างที่ `/admin/kit` + อัปโหลดโลโก้/ภาพหน้าจอองค์กรตัวอย่าง/B-roll
  - R6 เปิดทดลอง: หลังนักกฎหมาย (brand-10) + /terms /privacy ฉบับใหม่ + ผู้ทำบัญชียืนยันภาษี เท่านั้น · ก่อนนั้น `partner_signup` = staff_only
- คำถามรอ Kelvin: brand-06 คืนเงินหลังจ่าย (ใช้: หักรอบหน้า) · 07 ผูกลูกค้านานเท่าไร (ใช้: ไม่จำกัด) · 08 ลิงก์มีผลกี่วัน (ใช้: 30) · 09 ส่วนลดแนะนำเพื่อนคู่กันไหม · 13 Q6 ซื้อส่วนตัว = ค่านายหน้า? (ใช้: ใช่) · 14 Q8 พาร์ทเนอร์จด VAT (ใช้: รอ ไม่เข้ารอบ) · 15 Q7/Q9 (ใช้: ปัดลง/ไม่หักค่าโอน) · 21 Q-R2-1 ชื่อองค์กรที่ยินยอม · 22 Q-R2-2 referral.changed ไม่มี via · 24 Q-R3-1 · Q-D1–D3
- งานของ Kelvin อื่น: brand-01 เครื่องหมายการค้า · 02 @raanny โซเชียล · 10 นักกฎหมาย · 11 เพจทางการ
- ปิดแล้ว: brand-03, 04, 05, 12, 16, 17, 18, 19, 20 (ข้ามทดสอบร่วม), 23 (R3 ขึ้น)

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
