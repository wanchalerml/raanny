"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const KINDS: Record<string, string> = {
  logo: "โลโก้", screenshot: "ภาพหน้าจอ (องค์กรตัวอย่าง)", broll_vertical: "B-roll แนวตั้ง", broll_horizontal: "B-roll แนวนอน",
  cover: "กรอบปก", guide: "คู่มือแบรนด์", other: "อื่น ๆ",
};

// FR-R43: an admin sends a file straight to raanny-api (streamed into R2); it starts as a draft.
export function KitUpload() {
  const router = useRouter();
  const [kind, setKind] = useState("logo");
  const [title, setTitle] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  async function onChange(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (title.trim().length < 2) return setMsg("ตั้งชื่อไฟล์ก่อน");
    setMsg("กำลังอัปโหลด…");
    const res = await fetch(`/api/v1/kit?kind=${encodeURIComponent(kind)}&title=${encodeURIComponent(title.trim())}`, {
      method: "PUT", body: f, headers: { "content-type": f.type }, credentials: "same-origin",
    }).catch(() => null);
    const body = res ? ((await res.json().catch(() => ({}))) as { message?: string }) : {};
    if (!res?.ok) return setMsg(body.message ?? "อัปโหลดไม่สำเร็จ");
    setMsg("อัปโหลดแล้ว (ฉบับร่าง — กดเผยแพร่เมื่อตรวจแล้ว)");
    setTitle("");
    e.target.value = "";
    router.refresh();
  }
  const input = "rounded-md border border-slate-300 px-3 py-2 text-sm";
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1 text-sm">ชนิด
        <select value={kind} onChange={(e) => setKind(e.target.value)} className={input}>{Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </label>
      <label className="flex flex-col gap-1 text-sm">ชื่อ<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} className={input} /></label>
      <label className="flex flex-col gap-1 text-sm">ไฟล์ (JPG PNG SVG PDF MP4 ≤ 100 MB)<input type="file" accept="image/jpeg,image/png,image/svg+xml,application/pdf,video/mp4" onChange={onChange} className="text-sm" /></label>
      {msg && <p className="w-full text-sm text-slate-600" role="status">{msg}</p>}
    </div>
  );
}
