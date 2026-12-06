// #mcp-privacy-raanny: the privacy text for the Claude connector (MCP-5), as Kelvin approved it
// (#mcp-privacy-ok 3 Dec 2569 02:17, confirmed 7 Dec 03:01). The Thai is the approved draft in docs/milestones/MCP.md word
// for word (test/privacy-mcp.test.ts compares them); the English is its translation. Changing the meaning needs KOOL/Kelvin.
export const PRIVACY_MCP_ANCHOR = "ai-mcp";

export const PRIVACY_MCP_TH = {
  title: "การเชื่อมต่อผู้ช่วย AI ภายนอก (เช่น Claude ของ Anthropic)",
  body:
    "เมื่อพาร์ทเนอร์เชื่อมต่อ Raanny กับผู้ช่วย AI ที่ใช้เอง (เช่น เพิ่ม Raanny เป็น connector ใน Claude.ai) และกดอนุญาตในหน้าของ Raanny " +
    "ผู้ช่วยนั้นจะอ่านข้อมูลของพาร์ทเนอร์ได้เท่าที่พาร์ทเนอร์เห็นในแอป ได้แก่ ลิงก์แนะนำและจำนวนคลิก สถิติการสมัครและยอดซื้อแบบรวม " +
    "(ไม่มีข้อมูลระบุตัวผู้ซื้อ) ยอดค่าคอมและสถานะการโอน และโปรแกรมที่เปิดรับ เพื่อตอบคำถามของพาร์ทเนอร์ ข้อมูลที่ส่งไปจะถูกประมวลผล" +
    "โดยผู้ให้บริการ AI รายนั้นตามนโยบายความเป็นส่วนตัวของผู้ให้บริการ (Anthropic อาจประมวลผลข้อมูลนอกประเทศไทย) Raanny เก็บเฉพาะ" +
    "บันทึกว่าเรียกเครื่องมือใด เมื่อใด และผลสำเร็จหรือไม่ ไม่เก็บเนื้อหาคำถามหรือคำตอบ การเชื่อมต่อนี้อ่านอย่างเดียว ไม่โอน ถอน " +
    "หรือแก้บัญชีรับเงิน และยกเลิกได้ทุกเมื่อที่ ",
  revokeLabel: "โปรไฟล์ › การเชื่อมต่อ AI",
  tail: " (มีผลทันที)",
} as const;

export const PRIVACY_MCP_EN = {
  title: "Connecting an external AI assistant (such as Anthropic's Claude)",
  body:
    "When a partner connects Raanny to an AI assistant they use themselves (for example, by adding Raanny as a connector in Claude.ai) " +
    "and presses Allow on Raanny's page, that assistant can read the partner's data only as far as the partner can see it in the app: " +
    "referral links and click counts, sign-up and purchase statistics in aggregate (no data that identifies a buyer), commission " +
    "balances and payout status, and the programs open to join, in order to answer the partner's questions. The data sent is processed " +
    "by that AI provider under the provider's own privacy policy (Anthropic may process data outside Thailand). Raanny keeps only a " +
    "record of which tool was called, when, and whether it succeeded; it does not keep the content of questions or answers. This " +
    "connection is read-only: it does not transfer or withdraw money or change payout accounts, and it can be revoked at any time at ",
  revokeLabel: "Profile › AI connections",
  tail: " (takes effect immediately).",
} as const;
