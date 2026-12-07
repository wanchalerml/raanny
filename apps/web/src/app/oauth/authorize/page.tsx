import { getMyPartner, MCP_SCOPE, mcpConsentClient, mcpConsentProblem } from "@raanny/db";
import { BRAND } from "@/lib/brand";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { mcpConsentAction } from "../actions";

// #mcp-all-raanny (MCP-5): "เชื่อมต่อ Claude กับ Raanny" — the authorization endpoint of the connector's OAuth 2.1.
// The partner must be signed in here (their cookie lives on this host). Read only; no money path.
const FIELDS = ["response_type", "client_id", "redirect_uri", "code_challenge", "code_challenge_method", "state", "scope", "resource"] as const;

export default async function AuthorizePage({ searchParams }: PageProps<"/oauth/authorize">) {
  const sp = await searchParams;
  const q: Record<string, string> = {};
  for (const k of FIELDS) {
    const v = sp[k];
    if (typeof v === "string" && v.length <= 2000) q[k] = v;
  }
  const here = `/oauth/authorize?${new URLSearchParams(q)}`;
  const { session, actor } = await requireViewer(here);
  const shell = (children: React.ReactNode) => (
    <main className="mx-auto max-w-md px-4 py-12">
      <div className="flex items-center gap-2.5">
        <span className="logo-mark" aria-hidden>R</span>
        <span className="text-lg font-bold">{BRAND.name}</span>
        <span className="text-sm text-slate-500">{BRAND.providedBy}</span>
      </div>
      <div className="glass mt-8 p-6">{children}</div>
    </main>
  );

  // #mcp-raanny-connect-blocked (7 Dec 2569): one cookie holds one session, so a staff sign-in in the same browser
  // replaces the partner one. Ask for the partner sign-in instead of failing (the db refuses a staff actor here).
  if (actor.kind !== "partner") {
    return shell(<>
      <h1 className="text-xl font-bold">ตอนนี้เข้าสู่ระบบแบบเจ้าหน้าที่</h1>
      <p className="mt-2 text-sm text-slate-600">
        บัญชี {session.email ?? ""} เข้าสู่ระบบแบบเจ้าหน้าที่ Bisedd อยู่ · การเชื่อมต่อ Claude ใช้บัญชีพาร์ทเนอร์ ·
        กดด้านล่างเพื่อเข้าสู่ระบบแบบพาร์ทเนอร์ (Google บัญชีเดิมได้) แล้วจะกลับมาหน้านี้
      </p>
      <a href={`/auth/google/start?next=${encodeURIComponent(here)}`} className="mt-6 inline-block rounded-xl bg-brand-600 px-5 py-2.5 font-semibold text-white">
        เข้าสู่ระบบแบบพาร์ทเนอร์
      </a>
    </>);
  }
  const { DB } = await getEnv();
  const client = q.client_id && q.redirect_uri ? await mcpConsentClient(DB, actor, { clientId: q.client_id, redirectUri: q.redirect_uri }) : null;
  const partner = await getMyPartner(DB, actor);

  if (!client) {
    // say which check failed (client ids and redirect URIs are public values) and leave it in the Workers log
    const why = q.client_id && q.redirect_uri ? await mcpConsentProblem(DB, actor, { clientId: q.client_id, redirectUri: q.redirect_uri }) : null;
    const reason = !q.client_id || !q.redirect_uri ? "missing_params" : (why?.problem ?? "unknown");
    console.log(JSON.stringify({ mcp: "consent_refused", reason, client_id: q.client_id ?? null, redirect_uri: q.redirect_uri ?? null,
      registered: why?.problem === "redirect_mismatch" ? why.registered : null }));
    return shell(<>
      <h1 className="text-xl font-bold">ลิงก์เชื่อมต่อไม่ถูกต้อง</h1>
      <p className="mt-2 text-sm text-slate-600">
        {reason === "unknown_client" ? "Raanny ไม่รู้จักแอปนี้ (client_id ไม่มีในระบบ) · ลบ connector Raanny ใน Claude แล้วเพิ่มใหม่ เพื่อให้ Claude ลงทะเบียนใหม่"
          : reason === "redirect_mismatch" ? "ที่อยู่กลับ (redirect_uri) ไม่ตรงกับที่แอปนี้ลงทะเบียนไว้ · ลบ connector Raanny ใน Claude แล้วเพิ่มใหม่"
          : "ลิงก์ขาด client_id หรือ redirect_uri · ลองกด Connect จาก Claude อีกครั้ง"}
      </p>
      <dl className="mt-4 break-all rounded-lg bg-slate-50 p-3 text-xs text-slate-600" data-testid="consent-problem">
        <dt className="font-semibold">รหัสปัญหา</dt><dd>{reason}</dd>
        <dt className="mt-2 font-semibold">client_id</dt><dd>{q.client_id ?? "-"}</dd>
        <dt className="mt-2 font-semibold">redirect_uri</dt><dd>{q.redirect_uri ?? "-"}</dd>
        {why?.problem === "redirect_mismatch" && (<><dt className="mt-2 font-semibold">ลงทะเบียนไว้</dt><dd>{why.registered.join(" · ")}</dd></>)}
      </dl>
    </>);
  }
  const bad = q.response_type !== "code" || q.code_challenge_method !== "S256" || !q.code_challenge || (q.scope && q.scope.split(" ").some((s) => s !== MCP_SCOPE));
  if (bad) {
    return shell(<>
      <h1 className="text-xl font-bold">คำขอเชื่อมต่อไม่ครบ</h1>
      <p className="mt-2 text-sm text-slate-600">ต้องใช้ response_type=code และ PKCE (S256) · scope ที่รองรับคือ read เท่านั้น</p>
    </>);
  }
  if (!partner || (partner.status !== "active" && partner.status !== "verified")) {
    return shell(<>
      <h1 className="text-xl font-bold">เชื่อมต่อได้เฉพาะพาร์ทเนอร์</h1>
      <p className="mt-2 text-sm text-slate-600">บัญชี {session.email ?? ""} ยังไม่เป็นพาร์ทเนอร์ Raanny ที่ใช้งานอยู่</p>
    </>);
  }
  return shell(<>
    <h1 className="text-xl font-bold">เชื่อมต่อ {client.client_name} กับ Raanny</h1>
    <p className="mt-2 text-sm text-slate-600">ในนาม <span className="font-semibold text-slate-800">{partner.display_name}</span> ({session.email ?? ""})</p>
    <p className="mt-4 text-sm font-semibold">{client.client_name} จะอ่านได้ (อ่านอย่างเดียว):</p>
    <ul className="mt-2 list-disc pl-5 text-sm text-slate-700">
      <li>ลิงก์และจำนวนคลิกของคุณ</li>
      <li>สถิติ: คลิก สมัคร ยอดซื้อ (ไม่มีข้อมูลระบุตัวผู้ซื้อ)</li>
      <li>ยอดค่าคอมและสถานะการโอน</li>
      <li>โปรแกรมที่เปิดรับ</li>
    </ul>
    <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
      ทำไม่ได้: โอน/ถอนเงิน แก้บัญชีรับเงิน อนุมัติจ่าย หรือเปลี่ยนการตั้งค่า · ข้อมูลที่ส่งไปจะถูกประมวลผลโดยผู้ให้บริการ AI ตามนโยบายของผู้ให้บริการรายนั้น ·
      ยกเลิกได้ทุกเมื่อที่ โปรไฟล์ › การเชื่อมต่อ AI · <a href="/privacy#ai-mcp" className="underline">ความเป็นส่วนตัว</a>
    </p>
    <p className="mt-3 text-xs text-slate-500">หลังอนุญาตจะกลับไปที่ {client.redirect_host}</p>
    <form action={mcpConsentAction} className="mt-6 flex flex-wrap gap-3">
      {FIELDS.map((k) => (q[k] ? <input key={k} type="hidden" name={k} value={q[k]} /> : null))}
      <button name="decision" value="allow" className="rounded-xl bg-brand-600 px-5 py-2.5 font-semibold text-white">อนุญาต</button>
      <button name="decision" value="deny" className="rounded-xl border border-white/15 px-5 py-2.5 font-semibold text-slate-800">ไม่อนุญาต</button>
    </form>
  </>);
}
