"use client";

import { useActionState, type ReactNode } from "react";
import type { FormState } from "@/app/app/actions";

// A form bound to a Server Action that shows its error / success line.
export function ActionForm(props: {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  children: ReactNode;
  submit: string;
  className?: string;
}) {
  const [state, formAction, pending] = useActionState(props.action, undefined);
  return (
    <form action={formAction} className={props.className ?? "flex flex-col gap-3"}>
      {props.children}
      {state?.error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700" role="alert">{state.error}</p>}
      {state?.ok && <p className="rounded-md bg-green-50 p-2 text-sm text-green-800" role="status">{state.ok}</p>}
      <button disabled={pending} className="self-start rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
        {pending ? "กำลังบันทึก…" : props.submit}
      </button>
    </form>
  );
}
