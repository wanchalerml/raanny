// FR-R64: field encryption and the tax-ID HMAC (Web Crypto: Workers and Node 22).
// Encrypted values look like "v1.<iv base64url>.<ciphertext base64url>" so the key can be rotated later
// (a new version decrypts old rows with the old key, writes new rows with the new one).

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64Decode(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export type DataKeys = {
  /** version written into new values */
  current: number;
  /** base64 (standard or url) 32-byte keys by version */
  keys: Record<number, string>;
};

/** RAANNY_DATA_KEY is key version 1. A rotation adds version 2 here and keeps 1 for reading old rows. */
export function dataKeysFromEnv(env: { RAANNY_DATA_KEY?: string }): DataKeys | null {
  if (!env.RAANNY_DATA_KEY) return null;
  return { current: 1, keys: { 1: env.RAANNY_DATA_KEY } };
}

/**
 * The 32 key bytes from RAANNY_DATA_KEY: base64 (`openssl rand -base64 32`, 44 characters) or hex
 * (`openssl rand -hex 32`, 64 characters). Quotes and spaces around the value are ignored. null = not usable.
 */
export function dataKeyBytes(value: string): Uint8Array<ArrayBuffer> | null {
  const v = value.trim().replace(/^["']|["']$/g, "").trim();
  if (/^[0-9a-fA-F]{64}$/.test(v)) {
    const out = new Uint8Array(new ArrayBuffer(32));
    for (let i = 0; i < 32; i++) out[i] = parseInt(v.slice(i * 2, i * 2 + 2), 16);
    return out;
  }
  if (!/^[A-Za-z0-9+/_-]{42,44}={0,2}$/.test(v)) return null;
  try {
    const raw = b64Decode(v);
    return raw.length === 32 ? raw : null;
  } catch {
    return null;
  }
}

async function aesKey(value: string): Promise<CryptoKey> {
  const raw = dataKeyBytes(value);
  if (!raw) throw new Error("RAANNY_DATA_KEY must be 32 bytes (base64 or hex)");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptField(keys: DataKeys, plaintext: string): Promise<string> {
  const key = await aesKey(keys.keys[keys.current]!);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plaintext)));
  return `v${keys.current}.${b64urlEncode(iv)}.${b64urlEncode(ct)}`;
}

export async function decryptField(keys: DataKeys, value: string): Promise<string> {
  const m = /^v(\d+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(value);
  if (!m) throw new Error("not an encrypted field");
  const k = keys.keys[Number(m[1])];
  if (!k) throw new Error(`no data key for version ${m[1]}`);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64Decode(m[2]) }, await aesKey(k), b64Decode(m[3]));
  return dec.decode(pt);
}

/**
 * HMAC-SHA256 hex of a 13-digit tax ID (non-digits removed), with RAANNY_TAXID_HMAC_KEY — the same value Bisedd
 * sends as payer_tax_id_hash (IC-03, brand-17).
 */
export async function taxIdHmac(key: string, taxId: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(taxId.replace(/\D/g, ""))));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Thai 13-digit national ID / juristic registration number check digit. */
export function validThaiId(id: string): boolean {
  if (!/^\d{13}$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(id[i]) * (13 - i);
  return (11 - (sum % 11)) % 10 === Number(id[12]);
}
