"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import type { FormState } from "@/app/app/actions";

// A form bound to a Server Action that shows its error / success line.
// Submitted by hand (not <form action>) so React does not clear what the person typed when the server says no;
// the fields are cleared only after a success.
export function ActionForm(props: {
  action: (state: FormState, form: FormData) => Promise<FormState>;
  children: ReactNode;
  submit: string;
  className?: string;
  /** a long form: on a phone the submit button stays at the bottom of the screen while the form is in view (#ux-all ข้อ 5) */
  sticky?: boolean;
}) {
  const [state, formAction, pending] = useActionState(props.action, undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form
      ref={ref}
      className={props.className ?? "flex flex-col gap-3"}
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        startTransition(() => formAction(data));
      }}
    >
      {props.children}
      {state?.error && <p className="rounded-md bg-red-50 p-2 text-sm text-red-700" role="alert">{state.error}</p>}
      {state?.ok && <p className="rounded-md bg-green-50 p-2 text-sm text-green-800" role="status">{state.ok}</p>}
      <div className={props.sticky ? "sticky bottom-2 z-10 rounded-xl border border-white/10 bg-[#0a0a12]/90 p-2 backdrop-blur-xl sm:static sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none" : "contents"}>
        <button disabled={pending} className={`self-start rounded-lg bg-brand-600 px-4 py-2 font-semibold text-white hover:bg-brand-700 disabled:opacity-60${props.sticky ? " w-full sm:w-auto" : ""}`}>
          {pending ? "กำลังบันทึก…" : props.submit}
        </button>
      </div>
    </form>
  );
}
