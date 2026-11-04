"use client";

import { useState } from "react";

// FR-R14: QR as SVG/PNG and share cards (1080×1920 story, 1200×630 link), drawn in the browser from our own
// QR SVG — no external service, no income figures on the card.
type Props = { svg: string; url: string; code: string; displayName: string; fileBase: string };

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function loadSvg(svg: string): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  await img.decode();
  return img;
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error("toBlob"))), "image/png"));
}

async function card(p: Props, w: number, h: number): Promise<Blob> {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff7ed";
  g.fillRect(0, 0, w, h);
  const portrait = h > w;
  const qr = await loadSvg(p.svg);
  const qrSize = portrait ? w * 0.6 : h * 0.62;
  const qrX = portrait ? (w - qrSize) / 2 : w - qrSize - h * 0.12;
  const qrY = portrait ? h * 0.36 : (h - qrSize) / 2;
  g.fillStyle = "#ffffff";
  g.fillRect(qrX - 16, qrY - 16, qrSize + 32, qrSize + 32);
  g.drawImage(qr, qrX, qrY, qrSize, qrSize);
  const font = '"Noto Sans Thai", "Leelawadee UI", Tahoma, sans-serif';
  const left = portrait ? w / 2 : h * 0.12;
  g.textAlign = portrait ? "center" : "left";
  g.fillStyle = "#7c2d12";
  g.font = `700 ${portrait ? 64 : 48}px ${font}`;
  g.fillText("ลองใช้ Bisedd", left, portrait ? h * 0.12 : h * 0.26);
  g.fillStyle = "#111827";
  g.font = `400 ${portrait ? 40 : 30}px ${font}`;
  g.fillText("ใบเสร็จ ใบกำกับภาษี บัญชี อัตโนมัติ", left, portrait ? h * 0.17 : h * 0.36);
  g.font = `600 ${portrait ? 44 : 32}px ${font}`;
  g.fillText(`แนะนำโดย ${p.displayName}`, left, portrait ? h * 0.25 : h * 0.52);
  g.font = `700 ${portrait ? 56 : 40}px ui-monospace, monospace`;
  g.fillText(`รหัส ${p.code}`, left, portrait ? h * 0.31 : h * 0.64);
  g.fillStyle = "#374151";
  g.font = `400 ${portrait ? 34 : 24}px ${font}`;
  g.fillText(p.url.replace(/^https?:\/\//, ""), left, portrait ? h * 0.8 : h * 0.76);
  g.font = `400 ${portrait ? 30 : 20}px ${font}`;
  g.fillText("ผู้แนะนำได้รับค่าตอบแทนเมื่อมีการซื้อ · ให้บริการโดย Bisedd", left, portrait ? h * 0.92 : h * 0.9);
  return canvasBlob(c);
}

export function QrTools(p: Props) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const run = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };
  const btn = "rounded-md border border-slate-300 px-3 py-1.5 text-sm hover:bg-slate-50 disabled:opacity-50";
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={btn} onClick={async () => { await navigator.clipboard.writeText(p.url); setCopied(true); }}>
        {copied ? "คัดลอกแล้ว" : "คัดลอกลิงก์"}
      </button>
      <button type="button" className={btn} onClick={() => download(new Blob([p.svg], { type: "image/svg+xml" }), `${p.fileBase}-qr.svg`)}>QR SVG</button>
      <button type="button" className={btn} disabled={busy} onClick={run(async () => {
        const c = document.createElement("canvas");
        c.width = c.height = 1024;
        const g = c.getContext("2d")!;
        g.drawImage(await loadSvg(p.svg), 0, 0, 1024, 1024);
        download(await canvasBlob(c), `${p.fileBase}-qr.png`);
      })}>QR PNG</button>
      <button type="button" className={btn} disabled={busy} onClick={run(async () => download(await card(p, 1080, 1920), `${p.fileBase}-story.png`))}>การ์ดสตอรี่</button>
      <button type="button" className={btn} disabled={busy} onClick={run(async () => download(await card(p, 1200, 630), `${p.fileBase}-card.png`))}>การ์ดลิงก์</button>
    </div>
  );
}
