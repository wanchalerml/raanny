"use client";

import { useState } from "react";

export function CopyButton({ text, label = "คัดลอก" }: { text: string; label?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${done ? "border-green-700/50 text-green-700" : "border-white/15 text-slate-800 hover:border-white/30 hover:bg-white/5"}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          setDone(false);
        }
      }}
    >
      {done ? "คัดลอกแล้ว" : label}
    </button>
  );
}
