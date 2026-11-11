import Link from "next/link";
import { redirect } from "next/navigation";
import { hasRole, payoutRuns } from "@raanny/db";
import { ActionForm } from "@/components/action-form";
import { getEnv } from "@/lib/server/env";
import { requireViewer } from "@/lib/server/session";
import { baht } from "@/lib/stats";
import { approveRunAction, paidAction, voidAction } from "../actions";

const RUN: Record<string, string> = { draft: "รอ Bisedd คำนวณภาษี", priced: "รออนุมัติ", approved: "อนุมัติแล้ว รอโอน", done: "เสร็จ", cancelled: "ยกเลิก" };

// FR-R31–R34: pay runs. Transfers are made by hand from RREVX's bank account (no automatic transfer, FR-R33).
export default async function PayoutsPage() {
  const { actor } = await requireViewer("/admin/payouts");
  if (actor.kind !== "staff" || (!hasRole(actor, "payout_approver") && !hasRole(actor, "reviewer"))) redirect("/admin");
  const { DB } = await getEnv();
  const runs = await payoutRuns(DB, actor);
  const canPay = hasRole(actor, "payout_approver");
  const td = "px-2 py-1";
  const input = "rounded-md border border-slate-300 px-2 py-1 text-sm";
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <p className="text-sm"><Link href="/admin" className="underline">← เจ้าหน้าที่</Link></p>
      <h1 className="mt-2 text-2xl font-bold">รอบจ่ายค่าคอม</h1>
      <p className="mt-1 text-sm text-slate-600">ระบบสร้างรอบทุกวัน 06:00 น. → Bisedd คำนวณหัก ณ ที่จ่าย (IC-05) → ผู้อนุมัติจ่ายตรวจยอดรวมแล้วอนุมัติ → โอนจากบัญชี RREVX → บันทึกเลขอ้างอิง → Bisedd ออก 50 ทวิ (IC-06) · อนุมัติรอบที่มีรายการของตัวเองไม่ได้ · ค่าคอมเข้ารอบเมื่อครบกำหนดหลังวันปิดยอด (ค่าตั้ง) และไม่ต่ำกว่ายอดขั้นต่ำ · พาร์ทเนอร์จด VAT ได้ค่าคอม + VAT และต้องส่งใบกำกับภาษีก่อนบันทึกโอน</p>
      {runs.length === 0 && <p className="mt-6 rounded-lg bg-slate-50 p-4 text-slate-600">ยังไม่มีรอบจ่าย</p>}
      <div className="mt-6 flex flex-col gap-6">
        {runs.map((r) => (
          <article key={r.id} className="rounded-lg border border-slate-200 p-4">
            <p className="font-semibold">รอบ {r.pay_date} · {RUN[r.status] ?? r.status} <span className="font-normal text-slate-600">· {r.items.length} คน · ค่าคอม {baht(r.gross_satang)} · หัก {baht(r.wht_satang)}{r.vat_satang ? ` · VAT ${baht(r.vat_satang)}` : ""} · โอนรวม <b>{baht(r.net_satang)}</b> บาท</span></p>
            {r.price_error && <p className="mt-1 text-sm text-red-700">Bisedd ยังคำนวณไม่ได้: {r.price_error}</p>}
            {r.approved_by && <p className="text-xs text-slate-500">อนุมัติโดย {r.approved_by}</p>}
            <div className="mt-2 scroll-x overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead className="text-left text-slate-600"><tr><th className={td}>ผู้รับ</th><th className={td}>บัญชี</th><th className={`${td} text-right`}>ค่าคอม</th><th className={`${td} text-right`}>หัก</th><th className={`${td} text-right`}>VAT</th><th className={`${td} text-right`}>โอน</th><th className={td}>สถานะ</th><th className={td}></th></tr></thead>
                <tbody>
                  {r.items.map((i) => (
                    <tr key={i.id} className="border-t border-slate-100 align-top">
                      <td className={td}>{i.payee_name}<span className="block text-xs text-slate-500">{i.display_name}</span></td>
                      <td className={td}>{i.bank}</td>
                      <td className={`${td} text-right tabular-nums`}>{baht(i.gross_satang)}</td>
                      <td className={`${td} text-right tabular-nums`}>{i.wht_satang === null ? "–" : baht(i.wht_satang)}</td>
                      <td className={`${td} text-right tabular-nums`}>{i.vat_satang ? baht(i.vat_satang) : "–"}</td>
                      <td className={`${td} text-right tabular-nums`}>{i.net_satang === null ? "–" : baht(i.net_satang)}</td>
                      <td className={td}>{i.status}{i.wht_cert_no && <span className="block text-xs">50 ทวิ {i.wht_cert_no}</span>}{i.sync_error && <span className="block text-xs text-red-700">แจ้ง Bisedd ไม่สำเร็จ: {i.sync_error}</span>}
                        {(i.vat_satang ?? 0) > 0 && (i.tax_invoice_no
                          ? <span className="block text-xs">ใบกำกับ {i.tax_invoice_no} ลว. {i.tax_invoice_date}{i.tax_invoice_file_id && <> · <a href={`/api/v1/files/${i.tax_invoice_file_id}`} className="underline" rel="noopener noreferrer">เปิดไฟล์</a></>}</span>
                          : <span className="block text-xs text-amber-800">รอใบกำกับภาษีจากพาร์ทเนอร์</span>)}</td>
                      <td className={td}>
                        {canPay && i.status === "approved" && !((i.vat_satang ?? 0) > 0 && !i.tax_invoice_no) && (
                          <ActionForm action={paidAction} submit="บันทึกว่าโอนแล้ว" className="flex flex-col gap-1">
                            <input type="hidden" name="item" value={i.id} />
                            <input name="ref" required minLength={3} maxLength={64} placeholder="เลขอ้างอิงการโอน" className={input} />
                          </ActionForm>
                        )}
                        {canPay && ["draft", "priced", "approved"].includes(i.status) && (
                          <details className="mt-1"><summary className="cursor-pointer text-xs underline">{i.status === "approved" ? "โอนไม่สำเร็จ" : "เอาออกจากรอบ"}</summary>
                            <ActionForm action={voidAction} submit="ยืนยัน" className="mt-1 flex flex-col gap-1">
                              <input type="hidden" name="item" value={i.id} />
                              <input name="reason" required minLength={3} maxLength={300} placeholder="เหตุผล" className={input} />
                            </ActionForm>
                          </details>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canPay && r.status === "priced" && (
              <ActionForm action={approveRunAction} submit={`อนุมัติรอบนี้ โอนรวม ${baht(r.net_satang)} บาท`} className="mt-3 flex flex-col gap-2">
                <input type="hidden" name="batch" value={r.id} /><input type="hidden" name="net" value={r.net_satang} />
              </ActionForm>
            )}
            {canPay && r.status === "approved" && (
              <p className="mt-3 text-sm"><a href={`/admin/payouts/transfer?batch=${r.id}`} className="underline">ดาวน์โหลดไฟล์โอน (CSV มีเลขบัญชีเต็ม — บันทึกการดาวน์โหลด)</a></p>
            )}
          </article>
        ))}
      </div>
    </main>
  );
}
