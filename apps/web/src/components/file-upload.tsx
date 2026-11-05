"use client";

import { useState } from "react";

const TYPES = ["image/jpeg", "image/png", "application/pdf"];
const MAX = 5 * 1024 * 1024;

// FR-R63: sends the file straight to raanny-api (PUT /api/v1/files, streamed into the private R2 bucket) and keeps
// only the returned file id in the form. The page never sees the file again; reviewers open it through the API.
export function FileUpload({ name, purpose, label, onUploaded }: { name: string; purpose: string; label: string; onUploaded?: (file: File, id: string) => void }) {
  const [id, setId] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" | "ok" | "error"; text?: string }>({ kind: "idle" });
  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    setId("");
    if (!f) return setState({ kind: "idle" });
    if (!TYPES.includes(f.type)) return setState({ kind: "error", text: "รับเฉพาะ JPG, PNG หรือ PDF" });
    if (f.size > MAX) return setState({ kind: "error", text: "ไฟล์ต้องไม่เกิน 5 MB" });
    setState({ kind: "busy", text: "กำลังอัปโหลด…" });
    try {
      const res = await fetch(`/api/v1/files?purpose=${encodeURIComponent(purpose)}`, {
        method: "PUT", body: f, headers: { "content-type": f.type }, credentials: "same-origin",
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok || !body.id) return setState({ kind: "error", text: body.message ?? "อัปโหลดไม่สำเร็จ ลองใหม่อีกครั้ง" });
      setId(body.id);
      setState({ kind: "ok", text: `อัปโหลดแล้ว: ${f.name}` });
      onUploaded?.(f, body.id);
    } catch {
      setState({ kind: "error", text: "อัปโหลดไม่สำเร็จ ลองใหม่อีกครั้ง" });
    }
  }
  return (
    <label className="flex flex-col gap-1">
      <span className="text-sm font-medium">{label}</span>
      <input type="file" accept="image/jpeg,image/png,application/pdf" onChange={onChange} className="text-sm" />
      <input type="hidden" name={name} value={id} />
      {state.text && (
        <span className={`text-xs ${state.kind === "error" ? "text-red-700" : state.kind === "ok" ? "text-green-700" : "text-slate-500"}`} role={state.kind === "error" ? "alert" : "status"}>
          {state.text}
        </span>
      )}
    </label>
  );
}
