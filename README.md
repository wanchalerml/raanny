# Raanny (ร้านนี้)

โปรแกรมพาร์ทเนอร์แนะนำ Bisedd ที่ https://raanny.bisedd.com — ให้บริการโดย Bisedd (บริษัท แฮชบีเอ็กซ์ โกลบอล จำกัด)

- สเปก: `docs/SPEC.md` · กติกาและคำสั่ง: `CLAUDE.md` · milestone: `docs/milestones/`
- เริ่มต้น: `pnpm install` แล้ว `pnpm dev` (http://localhost:3000)
- ทดสอบ: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:db`

## Deploy (ต้องให้ Kelvin อนุมัติทุกครั้ง)

เว็บ `apps/web` เป็น Cloudflare Worker `raanny-web` (OpenNext) ที่ custom domain `raanny.bisedd.com` ใน zone bisedd.com
ตั้ง Cloudflare Workers Builds ให้ build จาก GitHub: root `apps/web`, build `pnpm run build:cf`, deploy `pnpm run deploy:cf`
ฐานข้อมูลเป็น Supabase project ของ Raanny เอง (ไม่ใช่ project ของ Bisedd)
