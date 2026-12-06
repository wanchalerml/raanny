# #mcp-all-raanny — Raanny MCP (MCP-5) ให้ Claude อ่านข้อมูลพาร์ทเนอร์

สเปก: rrevx `docs/cowork/mcp-all-platforms.md` MCP-0 + MCP-5 (KOOL v105 · Kelvin 2 ธ.ค. 2569 01:44 "ทำ mcp เพิ่มให้ทุก platform")
ต้นแบบ: `wanchalerml/bisedd` `services/mcp` + `docs/milestones/MCP.md` (FR-940–949) · branch `mcp-raanny`

พาร์ทเนอร์เพิ่ม Raanny เป็น custom connector ใน Claude.ai ที่ `https://raanny.bisedd.com/mcp` กดอนุญาตครั้งเดียว
แล้ว Claude อ่านลิงก์ สถิติ ค่าคอม และโปรแกรมของตัวเองได้ **อ่านอย่างเดียว ไม่มีเส้นทางเงิน**

## สถานะเทียบ MCP-0 / MCP-5

| ข้อ | ทำแล้ว |
| --- | --- |
| Streamable HTTP, JSON ทีละข้อความ, ไม่มี SSE/session, โปรโตคอล 2025-11-25 / 2025-06-18 / 2025-03-26 | ✅ `apps/api/src/mcp.ts` · GET/DELETE `/mcp` = 405 · batch = 400 |
| Workers Free, ไม่ใช้ `@modelcontextprotocol/sdk` ใน Worker | ✅ อยู่ใน raanny-api เดิม (0.04 MB) · SDK 1.32.2 เป็น devDependency ใช้แค่ใน e2e |
| OAuth 2.1: RFC 9728/8414 ที่รากโดเมน + DCR + PKCE S256 + `iss` | ✅ `/.well-known/oauth-protected-resource[/mcp]`, `/.well-known/oauth-authorization-server` · `/api/oauth/register\|token\|revoke` · หน้า ยินยอม `/oauth/authorize` (raanny-web, ใช้ login Google เดิม) |
| token เก็บ sha256 · access 1 ชม. · refresh หมุน + จับใช้ซ้ำ = ยกเลิก grant | ✅ code 5 นาทีใช้ครั้งเดียว (ใช้ซ้ำ = ยกเลิก grant) · refresh 30 วัน หมุนทุกครั้ง · ใช้ตัวเก่าซ้ำเกิน 30 วิ = ยกเลิก grant · refresh แล้ว access เก่าหยุดทันที |
| หน้า "การเชื่อมต่อ AI" ยกเลิกเองได้ | ✅ โปรไฟล์ › การเชื่อมต่อ AI (`/app/profile#ai`) รายการ + ปุ่มยกเลิก + วิธีเชื่อม 3 ขั้น |
| ทำในนามผู้ใช้ ผ่านสิทธิ์เดิม ห้าม service role | ✅ tool เรียกฟังก์ชันเดียวกับหน้าเว็บ (`listMyLinks`, `myFunnel`, `myCommission`, `myPayouts`, `myPrograms`) ด้วย actor พาร์ทเนอร์ของ grant — partner_id มาจาก actor เท่านั้น (FR-R54b) · ไม่มี secret ใหม่ |
| v1 อ่านอย่างเดียว ห้ามเส้นทางเงิน | ✅ 4 tool `readOnlyHint` · ชื่ออื่น (เช่น `request_payout`) = "ไม่มีเครื่องมือนี้ … ทำในแอปเท่านั้น" |
| ข้อความที่คนอื่นเขียน ห่อเป็นข้อมูล | — ไม่มีข้อความจากคนอื่นในผลลัพธ์ (ชื่อลิงก์/ชื่อโปรแกรมเป็นของพาร์ทเนอร์เองหรือของทีมงาน) |
| ปิดบังข้อมูลส่วนบุคคล | ✅ ไม่มีข้อมูลระบุตัวผู้ซื้อเลย (สถิติเป็นยอดรวม) · ไม่ส่งเลขบัญชี/ลิงก์ไฟล์ 50 ทวิ/เลขผู้เสียภาษี |
| ≤ 100 แถว + cursor · 60 ครั้ง/นาที/grant · Origin เฉพาะ claude.ai / claude.com / localhost | ✅ |
| audit `mcp.grant` / `mcp.revoke` / `mcp.call` ไม่เก็บเนื้อหา/argument/token · Worker ไม่ log token/คำตอบ | ✅ log มีแค่ method, ชื่อ tool, ผล (มี test) |
| สวิตช์ปิดทั้งระบบ ค่าเริ่ม ปิด | ✅ ค่าตั้ง `mcp_enabled` (0012 = `false`) · แก้ที่ /admin/settings: `false` · `["KELVIN"]` = เปิดเฉพาะรหัสในรายการ (ช่วงทดสอบ) · `true` |
| ทดสอบ unit + authz A≠B + e2e MCP SDK + dry-run | ✅ ดูหัวข้อ ตรวจแล้ว |
| /privacy = ร่างให้ Kelvin อนุมัติ · คู่มือ "เชื่อม Claude" | ✅ ร่างด้านล่าง (ยังไม่แก้หน้าใด) · คู่มือ 3 ขั้นอยู่ในหน้าโปรไฟล์ |

### tools (MCP-5)
| tool | อ่านอะไร |
| --- | --- |
| `my_links` | ลิงก์หลัก `/p/<รหัส>` + ลิงก์ต่อคลิป (slug, ช่องทาง, โปรแกรม, URL, คลิก) · `include_archived`, `cursor` |
| `my_stats` | คลิก ผู้ชมไม่ซ้ำ สมัคร ซื้อครั้งแรก ยอดซื้อ คืนเงิน ค่าคอมโดยประมาณ ตามช่วงวัน (`from`/`to` ≤ 92 วัน, ค่าเริ่ม 30 วันล่าสุด) รวม + รายวัน |
| `my_commissions` | ยอดคงเหลือ ค่าคอม หักคืน พักจ่าย ยอดรอถึงขั้นต่ำ แยกตามโปรแกรม + สถานะการโอนแต่ละรอบ (ยอด หัก ณ ที่จ่าย เลข 50 ทวิ) + รวมรายปี |
| `list_programs` | โปรแกรมที่เปิดอยู่ กติกาค่าแนะนำ ระยะผูกลูกค้า สถานะการเข้าร่วมของฉัน |

## การออกแบบ (ต่างจาก Bisedd เพราะ Raanny อยู่บน D1)
- **ไม่มี Worker/โดเมนใหม่**: MCP-5 กำหนด route บน `raanny.bisedd.com` เอง → เพิ่ม zone route ให้ raanny-api 2 ตัว (`/mcp`, `/.well-known/oauth-*`) แบบเดียวกับ `/api/*` ที่ใช้อยู่ · OAuth endpoints อยู่ใต้ `/api/oauth/*` (route เดิม) · หน้า ยินยอม เป็นหน้าของ raanny-web (คุกกี้ `__Host-raanny_session` อยู่ที่นั่น)
- **ตรรกะทั้งหมดใน `packages/db/src/mcp.ts`** (กติกา repo: เฉพาะ packages/db แตะ D1, รับ actor, audit ใน batch เดียวกับการเปลี่ยน) · migration `0012_mcp.sql`: `mcp_clients`, `mcp_grants`, `mcp_auth_codes`, `mcp_tokens` + ค่าตั้ง `mcp_enabled = false`
- แลก code: สร้าง grant **เฉพาะเมื่อ code ยังไม่ถูกใช้** แล้วค่อยใช้ code ใน transaction เดียว — สองคำขอแข่งกัน ตัวที่สองไม่มี grant → token ผิด foreign key → ยกเลิกทั้ง batch
- ทุกคำขอ `/mcp` (รวม notification): สวิตช์ → token (sha256, ไม่หมดอายุ) → grant ไม่ถูกยกเลิก → พาร์ทเนอร์ยัง active/verified → อัตรา 60/นาที → ไม่มี cache = ยกเลิกแล้วมีผลคำขอถัดไป
- CSP: ทุกหน้า `form-action 'self'` · เฉพาะ `/oauth/authorize` เพิ่ม `https://claude.ai https://claude.com http://localhost:* http://127.0.0.1:*` (เบราว์เซอร์ตรวจ form-action กับการ redirect หลังส่งฟอร์ม) · ที่อยู่กลับต้องตรงกับที่ลงทะเบียนทุกตัวอักษร ตรวจซ้ำตอนกดอนุญาต

## Threat model (สั้น)
| ภัย | กัน |
| --- | --- |
| token รั่ว | เก็บ sha256 · access 1 ชม. · refresh หมุน + จับใช้ซ้ำ · Worker ไม่ log token/argument/คำตอบ (test) · อ่านอย่างเดียว · ยกเลิกเองได้ / RFC 7009 / สวิตช์ |
| อ่านข้ามพาร์ทเนอร์ | partner_id มาจาก grant → actor เท่านั้น ไม่รับจาก argument · test: grant ของ A ไม่เห็นลิงก์/รหัส/ข้อมูลของ B ทุก tool · B ยกเลิก grant ของ A ไม่ได้ |
| สิทธิ์เปลี่ยนหลังอนุญาต | พาร์ทเนอร์ถูกระงับ/ปิด = token ใช้ไม่ได้ทันที (test) |
| เส้นทางเงิน | ไม่มี tool เขียนเลย · ชื่ออื่นตอบ "ทำในแอป" · ข้อความ instructions บอกซ้ำ |
| phishing ด้วย client ปลอม | DCR รับเฉพาะ redirect claude.ai / claude.com / loopback · ≤ 5 URI · 100 client/ชม. · หน้า ยินยอม แสดงชื่อ client + โฮสต์ปลายทาง + ชื่อพาร์ทเนอร์ · PKCE S256 บังคับ · `frame-ancestors 'none'` |
| DNS rebinding / เบราว์เซอร์ | ตรวจ Origin บน `/mcp` · bearer header เท่านั้น ไม่ใช้คุกกี้ |
| ยิงถี่ | 60/นาที/grant · body ≤ 64 KB (MCP) / 8 KB (OAuth) |

## ตรวจแล้ว (2 ธ.ค. 2569)
- `packages/db/test/mcp.test.ts` 10 ข้อ: DCR (redirect ที่อนุญาต), code + PKCE (verifier ผิด, หมดอายุ, client อื่น, resource อื่น, ใช้ซ้ำ = ยกเลิก grant), refresh หมุน / แข่งกันใน 30 วิ / ขโมยไปใช้ทีหลัง = ยกเลิก, access 1 ชม., RFC 7009, ยกเลิกเอง, สวิตช์ปิด/รายการรหัส, ระงับพาร์ทเนอร์, 60/นาที, **A อ่านของ B ไม่ได้ทุก tool**, ชื่อ tool เงิน = ปฏิเสธ, audit ไม่มี argument/token
- `apps/api/test/mcp.test.ts` 4 ข้อ: metadata 2 ฉบับ, 401 + `WWW-Authenticate`, Origin อื่น 403, GET 405, สวิตช์ปิด 503, DCR ปฏิเสธ redirect อื่น · **e2e กับ MCP SDK ทางการ 1.32.2**: discovery → DCR → PKCE → ยินยอม → token → initialize → tools/list → เรียกทั้ง 4 tool → tool เงิน = error → refresh (access เก่า 401) → revoke (401) · log ไม่มี token/code/ผลลัพธ์
- web: CSP test (form-action เพิ่มเฉพาะหน้า ยินยอม) · e2e responsive เพิ่มหน้า `/oauth/authorize` (224 test ผ่าน) · ลองใน Chromium จริง (build:cf + wrangler dev): กด อนุญาต → `https://claude.ai/api/mcp/auth_callback?code=rmcp_ac_…&state=…&iss=https://raanny.bisedd.com` · กด ไม่อนุญาต → `error=access_denied` · ไม่มี console error
- lint · typecheck · test ทั้ง repo · `wrangler deploy --dry-run`: raanny-api 0.04 MB, raanny-web 2.58 MB (ใต้ 3 MB ของ Workers Free)

## ขั้นขึ้น prod (งานนี้ไม่แตะเงิน/กฎหมาย = ไม่ต้อง #review · KOOL อนุมัติแทน Kelvin ได้)
1. **KOOL รัน `docs/ops/d1-console-0012.sql` ใน D1 Console** (ตารางใหม่ 4 + ค่าตั้ง `mcp_enabled=false` + แถว d1_migrations · ไม่มีการลบ/แก้ข้อมูลเดิม) → ตรวจ `https://raanny.bisedd.com/api/healthz` = `latest "0012"`, `missing []`, `recorded "0012"`
2. merge `mcp-raanny` → Workers Builds deploy raanny-api (route ใหม่ 2 ตัวใน `wrangler.jsonc`) + raanny-web เอง
   - ถ้า build ของ raanny-api ล้มที่ route (token ไม่มีสิทธิ์ zone) → Cloudflare › Workers › raanny-api › Settings › Domains & Routes › Add route: `raanny.bisedd.com/mcp` และ `raanny.bisedd.com/.well-known/oauth-*` (zone bisedd.com)
3. DEV ตรวจจากภายนอก (`net.http_get`): `/.well-known/oauth-authorization-server` = JSON `issuer https://raanny.bisedd.com` · POST `/mcp` ไม่มี token = 401 + `WWW-Authenticate`
4. KOOL ตั้ง `mcp_enabled` = `["KELVIN"]` ที่ /admin/settings → เชื่อมจาก Claude.ai (คำสั่งด้านล่าง) ลองครบ 4 tool
5. ผ่านแล้วตั้ง `true` → แจ้ง Kelvin + ร่าง /privacy ให้อนุมัติ

```
#mcp-raanny-connect — เพิ่ม Raanny เป็น connector ใน Claude.ai (ทดสอบ)
ทำใน Chrome ทีละข้อ ถ่ายภาพหน้าจอทุกข้อ · ห้ามพิมพ์รหัสผ่าน/รหัสยืนยันแทน Kelvin · ห้ามจ่ายเงิน
0. ก่อนเริ่ม: raanny.bisedd.com/admin/settings › การเชื่อมต่อ Claude (MCP) = ["KELVIN"] (เปิดเฉพาะรหัส KELVIN)
1. เปิด https://claude.ai → Settings → Connectors (ถ้าต้องล็อกอิน หยุดให้ Kelvin ล็อกอินเอง)
2. Add custom connector → Name: Raanny · Remote MCP server URL: https://raanny.bisedd.com/mcp → Add
   (ไม่ต้องใส่ OAuth Client ID/Secret — เว้นว่าง)
3. กด Connect → จะเปิดหน้า raanny.bisedd.com "เชื่อมต่อ Claude กับ Raanny" → ถ้าต้องล็อกอิน Google หยุดให้ Kelvin ล็อกอินเอง
4. ตรวจว่าหน้าแสดงชื่อ client + "ในนาม <ชื่อพาร์ทเนอร์ของ Kelvin>" แล้วให้ Kelvin กด "อนุญาต" เอง (Cowork ห้ามกดแทน)
5. กลับมาที่ Claude.ai ต้องเห็น Raanny เป็น Connected และเครื่องมือ 4 ตัว (my_links, my_stats, my_commissions, list_programs)
6. แชทใหม่ เปิดใช้ Raanny แล้วถาม: "ลิงก์ Raanny ของฉันมีอะไรบ้าง คลิกเท่าไร" · "สรุปสถิติ 30 วันล่าสุด" · "ค่าคอมของฉันเหลือเท่าไร" · "มีโปรแกรมอะไรเปิดอยู่" → ถ่ายภาพคำตอบ
7. เปิด raanny.bisedd.com/app/profile#ai ต้องเห็นการเชื่อมต่อ 1 รายการ
รายงานกลับ: #mcp-raanny-connect-ok + ภาพข้อ 5, 6, 7 (ติด: #mcp-raanny-connect-blocked + ข้อที่ติด + ภาพ + ข้อความ error)
```

## ร่างข้อความความเป็นส่วนตัว (Kelvin อนุมัติ #mcp-privacy-ok 3 ธ.ค. 2569 02:17 · ยืนยันซ้ำ 7 ธ.ค. 03:01 — ขึ้นที่ `/privacy#ai-mcp` ไทย + อังกฤษ จาก `apps/web/src/lib/privacy-mcp.ts` · test เทียบคำต่อคำกับข้อความด้านล่าง)
> **การเชื่อมต่อผู้ช่วย AI ภายนอก (เช่น Claude ของ Anthropic)** — เมื่อพาร์ทเนอร์เชื่อมต่อ Raanny กับผู้ช่วย AI ที่ใช้เอง
> (เช่น เพิ่ม Raanny เป็น connector ใน Claude.ai) และกดอนุญาตในหน้าของ Raanny ผู้ช่วยนั้นจะอ่านข้อมูลของพาร์ทเนอร์ได้เท่าที่
> พาร์ทเนอร์เห็นในแอป ได้แก่ ลิงก์แนะนำและจำนวนคลิก สถิติการสมัครและยอดซื้อแบบรวม (ไม่มีข้อมูลระบุตัวผู้ซื้อ) ยอดค่าคอมและ
> สถานะการโอน และโปรแกรมที่เปิดรับ เพื่อตอบคำถามของพาร์ทเนอร์ ข้อมูลที่ส่งไปจะถูกประมวลผลโดยผู้ให้บริการ AI รายนั้นตาม
> นโยบายความเป็นส่วนตัวของผู้ให้บริการ (Anthropic อาจประมวลผลข้อมูลนอกประเทศไทย) Raanny เก็บเฉพาะบันทึกว่าเรียกเครื่องมือใด
> เมื่อใด และผลสำเร็จหรือไม่ ไม่เก็บเนื้อหาคำถามหรือคำตอบ การเชื่อมต่อนี้อ่านอย่างเดียว ไม่โอน ถอน หรือแก้บัญชีรับเงิน และ
> ยกเลิกได้ทุกเมื่อที่ โปรไฟล์ › การเชื่อมต่อ AI (มีผลทันที)

## ยังไม่ได้ทำ / ไม่ทำใน v1
- ลองกับ Claude.ai จริงบน prod (ขั้น 4) · ยังไม่ได้ deploy
- งานล้างแถว `mcp_tokens` / `mcp_auth_codes` / `mcp_clients` ที่หมดอายุ (ปริมาณน้อย ทำทีหลังได้ใน cron */5)
- tool เขียนทุกชนิด (สร้างลิงก์ ฯลฯ) = ไม่ทำใน v1 ตาม MCP-0
