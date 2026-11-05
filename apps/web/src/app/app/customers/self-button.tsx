"use client";

import { useActionState } from "react";
import { markSelfAction } from "../actions";

// FR-R20: one small form per row; the server checks the customer belongs to the signed-in partner.
export function SelfButton({ customerRef }: { customerRef: string }) {
  const [state, action, pending] = useActionState(markSelfAction, undefined);
  if (state?.ok) return <span className="text-xs text-green-700">{state.ok}</span>;
  return (
    <form action={action} className="flex items-center gap-2">
      <input type="hidden" name="customer" value={customerRef} />
      <button disabled={pending} className="text-xs text-slate-600 underline disabled:opacity-60"
        onClick={(e) => { if (!confirm("ยืนยันว่าองค์กรนี้เป็นของคุณเอง? กดแล้วแก้คืนเองไม่ได้")) e.preventDefault(); }}>
        เป็นของฉัน
      </button>
      {state?.error && <span className="text-xs text-red-700" role="alert">{state.error}</span>}
    </form>
  );
}
