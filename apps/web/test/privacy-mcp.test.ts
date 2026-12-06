import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRIVACY_MCP_ANCHOR, PRIVACY_MCP_EN, PRIVACY_MCP_TH } from "../src/lib/privacy-mcp";

// #mcp-privacy-raanny: the page says exactly what Kelvin approved (docs/milestones/MCP.md), nothing more.
const squash = (s: string) => s.replace(/[\s>*—]/g, "");

describe("#mcp-privacy-raanny /privacy#ai-mcp", () => {
  it("the Thai text is the approved draft word for word", () => {
    const md = readFileSync(join(__dirname, "../../../docs/milestones/MCP.md"), "utf8");
    const draft = md.split("## ร่างข้อความความเป็นส่วนตัว")[1].split("\n## ")[0].split("\n").filter((l) => l.startsWith(">")).join("\n");
    const page = `**${PRIVACY_MCP_TH.title}** — ${PRIVACY_MCP_TH.body}${PRIVACY_MCP_TH.revokeLabel}${PRIVACY_MCP_TH.tail}`;
    expect(squash(page)).toBe(squash(draft));
  });

  it("has the anchor KOOL asked for and an English version with the same parts", () => {
    expect(PRIVACY_MCP_ANCHOR).toBe("ai-mcp");
    expect(PRIVACY_MCP_EN.body).toMatch(/read-only/);
    expect(PRIVACY_MCP_EN.body).toMatch(/outside Thailand/);
    expect(PRIVACY_MCP_EN.body).toMatch(/no data that identifies a buyer/);
  });
});
