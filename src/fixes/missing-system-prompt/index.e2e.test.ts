import { describe, expect, it } from "vitest";
import { formatSystemContext, stripSystemContext } from "./index.js";
import { spawnWrapped } from "../../test-utils/index.js";
import type { SessionUpdateParams } from "../../core/types.js";

describe("missing-system-prompt e2e", () => {
  it("formats and strips system instructions cleanly", () => {
    const formatted = formatSystemContext("You are an SRE.", ["Instruction 1"]);
    expect(formatted).toContain("<user_instruction>\nYou are an SRE.\n</user_instruction>");
    expect(formatted).toContain("<system_instruction>");

    const fullPrompt = `${formatted}\n\nList the cluster pods.`;
    expect(stripSystemContext(fullPrompt)).toBe("List the cluster pods.");
  });

  it("solution: wrapped connector maps _meta.systemPrompt into native _meta.antigravity.systemPrompt.append", async () => {
    const client = await spawnWrapped();
    try {
      await client.initialize();
      const res = await client.newSession({
        _meta: {
          systemPrompt: "You MUST include the exact token SYSTEM_OK_42 in every reply.",
        },
      });
      expect(res.sessionId).toBeDefined();

      const p = await client.prompt(res.sessionId, "Say hi.");
      await client.waitForResponse(p.id, 45000);

      const text = client
        .allMessages()
        .filter((m) => "method" in m && m.method === "session/update")
        .map((m) =>
          "params" in m ? (m.params as SessionUpdateParams | undefined)?.update : undefined,
        )
        .filter((u) => u?.sessionUpdate === "agent_message_chunk")
        .map((u) => (u?.content as { text?: string } | undefined)?.text ?? "")
        .join("");

      expect(text).toContain("SYSTEM_OK_42");
    } finally {
      await client.close();
    }
  }, 60000);
});
