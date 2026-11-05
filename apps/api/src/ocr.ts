// R4: read a Thai ID card photo so the partner does not type it (Kelvin 5 Nov 2569 "อัพโหลดรูปบัตรแล้ว กรอกให้เลย").
// Workers AI (Cloudflare — already Raanny's provider, so no new processor for /privacy). The result only fills the
// form: the partner checks every field, the ID must pass its check digit, and a reviewer still compares the photo.
// Nothing read here is stored or logged.

export const OCR_MODEL_DEFAULT = "@cf/meta/llama-4-scout-17b-16e-instruct";
/** The browser sends a downscaled JPEG (≤ 1600 px); base64 of it stays well inside Workers Free's 10 ms CPU. */
export const MAX_OCR_BYTES = 700 * 1024;

export const OCR_PROMPT = `This is a photo of the front of a Thai national ID card (บัตรประจำตัวประชาชน).
Read it and answer with JSON only: {"name_th": "...", "id_number": "...", "address": "..."}.
- name_th: the Thai full name as printed after "ชื่อตัวและชื่อสกุล", including the title (นาย / นาง / นางสาว).
- id_number: the 13-digit identification number, digits only.
- address: the Thai address as printed after "ที่อยู่", on one line.
Use null for anything you cannot read clearly. Do not guess.`;

const DIGITS_TH = "๐๑๒๓๔๕๖๗๘๙";

function validThaiId(id: string): boolean {
  if (!/^\d{13}$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(id[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(id[12]);
}

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFC").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  return s && s.toLowerCase() !== "null" ? s.slice(0, max) : null;
};

export type IdCardFields = { name: string | null; tax_id: string | null; address: string | null };

/** Turns the model's answer (string or already-parsed object) into fields we trust enough to prefill. */
export function parseIdCard(answer: unknown): IdCardFields {
  let o: Record<string, unknown> | null = null;
  if (answer && typeof answer === "object") o = answer as Record<string, unknown>;
  else if (typeof answer === "string") {
    const m = answer.match(/\{[\s\S]*\}/);
    try {
      o = m ? (JSON.parse(m[0]) as Record<string, unknown>) : null;
    } catch {
      o = null;
    }
  }
  if (!o) return { name: null, tax_id: null, address: null };
  const rawId = typeof o.id_number === "string" || typeof o.id_number === "number" ? String(o.id_number) : "";
  const id = rawId.replace(/[๐-๙]/g, (d) => String(DIGITS_TH.indexOf(d))).replace(/\D/g, "");
  let name = clean(o.name_th, 200);
  if (name) name = name.replace(/^ชื่อตัวและชื่อสกุล\s*/, "").trim() || null;
  let address = clean(o.address, 500);
  if (address) address = address.replace(/^ที่อยู่\s*/, "").trim() || null;
  return { name, tax_id: validThaiId(id) ? id : null, address };
}

export function toBase64(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}
