"use client";

import { useState } from "react";
import { FileUpload } from "./file-upload";

const input = "rounded-md border border-slate-300 px-3 py-2";

/** A JPEG of at most 1600 px on the long side and ~650 KB, made in the browser (Workers Free: 10 ms CPU). */
async function downscale(file: File): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    for (const q of [0.85, 0.7, 0.55]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= 650 * 1024) return blob;
    }
  } catch {
    // PDFs and unreadable images are simply not read
  }
  return null;
}

// FR-R05 + Kelvin 5 Nov 2569 "อัพโหลดรูปบัตรแล้ว กรอกให้เลย": after the ID card photo is uploaded, Workers AI reads
// it and fills the empty fields. The partner checks and corrects everything before sending; a reviewer still checks.
export function KycIndividualFields() {
  const [name, setName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [address, setAddress] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  async function readCard(file: File) {
    if (!file.type.startsWith("image/")) return;
    setNote({ ok: true, text: "กำลังอ่านข้อมูลจากบัตร…" });
    const small = await downscale(file);
    if (!small) return setNote({ ok: false, text: "อ่านรูปนี้ไม่ได้ กรุณากรอกเอง" });
    const res = await fetch("/api/v1/ocr/id-card", { method: "POST", body: small, headers: { "content-type": "image/jpeg" }, credentials: "same-origin" }).catch(() => null);
    const got = res?.ok ? ((await res.json().catch(() => null)) as { name: string | null; tax_id: string | null; address: string | null } | null) : null;
    if (!got || (!got.name && !got.tax_id && !got.address)) return setNote({ ok: false, text: "อ่านข้อมูลจากบัตรไม่ได้ กรุณากรอกเอง" });
    if (got.name) setName((v) => v || got.name!);
    if (got.tax_id) setTaxId((v) => v || got.tax_id!);
    if (got.address) setAddress((v) => v || got.address!);
    setNote({ ok: true, text: "กรอกจากบัตรให้แล้ว — ตรวจทุกช่องให้ตรงกับบัตรก่อนกดส่ง" + (got.tax_id ? "" : " (เลขประจำตัวอ่านไม่ชัด กรอกเอง)") });
  }

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <FileUpload name="file1" purpose="id_card" label="รูปบัตรประชาชน (ด้านหน้า) — ระบบจะกรอกข้อมูลให้" onUploaded={(f) => void readCard(f)} />
        <FileUpload name="file2" purpose="selfie" label="รูปคุณถือบัตรประชาชน" />
      </div>
      {note && <p className={`text-sm ${note.ok ? "text-slate-600" : "text-amber-800"}`} role="status">{note.text}</p>}
      <label className="flex flex-col gap-1"><span className="text-sm font-medium">ชื่อ-นามสกุลตามบัตรประชาชน</span>
        <input name="legalName" required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} className={input} /></label>
      <label className="flex flex-col gap-1"><span className="text-sm font-medium">เลขประจำตัวประชาชน 13 หลัก</span>
        <input name="taxId" required inputMode="numeric" maxLength={17} autoComplete="off" value={taxId} onChange={(e) => setTaxId(e.target.value)} className={`${input} font-mono`} /></label>
      <label className="flex flex-col gap-1"><span className="text-sm font-medium">ที่อยู่ตามทะเบียนบ้าน (ใช้ใน 50 ทวิ)</span>
        <textarea name="address" required rows={3} maxLength={500} value={address} onChange={(e) => setAddress(e.target.value)} className={input} /></label>
    </>
  );
}
