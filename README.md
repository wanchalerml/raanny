# Raanny (ร้านนี้)

โปรแกรมพาร์ทเนอร์แนะนำ Bisedd ที่ https://raanny.bisedd.com — ให้บริการโดย Bisedd (บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด)

- สเปก: `docs/SPEC.md` · กติกาและคำสั่ง: `CLAUDE.md` · milestone: `docs/milestones/`
- เริ่มต้น: `pnpm install` แล้ว `pnpm dev` (http://localhost:3000)
- ทดสอบ: `pnpm lint && pnpm typecheck && pnpm test` (รวม test D1)

## Deploy (ต้องให้ Kelvin อนุมัติทุกครั้ง)

ทั้งหมดอยู่บน Cloudflare แผนฟรี (บัญชีเดียวกับ Bisedd) — `docs/SPEC-D1.md`
- เว็บ `apps/web` = Worker `raanny-web` (OpenNext) custom domain `raanny.bisedd.com` · Workers Builds: root `apps/web`, build `pnpm run build:cf`, deploy `pnpm run deploy:cf`
- API `apps/api` = Worker `raanny-api` route `raanny.bisedd.com/api/*` · Workers Builds: root `apps/api`, deploy `pnpm run deploy`
- ฐานข้อมูล D1 `raanny` (ใส่ `database_id` ใน `wrangler.jsonc` ทั้งสอง Worker) · migration: `wrangler d1 migrations apply raanny --remote` (ใน `apps/api`)
- ไฟล์ R2 `raanny-files` (ส่วนตัว)

## License

Source code: [AGPL-3.0-only](LICENSE) © 2026 HASHBX GLOBAL COMPANY LIMITED. Names, logos and brand assets are not covered — see [TRADEMARKS.md](TRADEMARKS.md).
Secrets are never stored in this repository; report security issues privately to support@rrevx.com (do not open a public issue).
