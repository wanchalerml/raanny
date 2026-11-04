import QRCode from "qrcode";

// FR-R14: QR as SVG text (rendered server-side; the browser turns it into PNG on demand).
export async function qrSvg(text: string): Promise<string> {
  return QRCode.toString(text, { type: "svg", errorCorrectionLevel: "M", margin: 2, color: { dark: "#111827", light: "#ffffff" } });
}
