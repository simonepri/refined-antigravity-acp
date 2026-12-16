import { afterEach, describe, expect, it } from "vitest";
import { spawnRawAgy, spawnWrapped, type AcpTestClient } from "../../test-utils/index.js";

describe("ask_question unhandled collision e2e", () => {
  const activeClients: AcpTestClient[] = [];

  afterEach(async () => {
    while (activeClients.length > 0) {
      const client = activeClients.pop();
      if (client) {
        await client.close().catch(() => {});
      }
    }
  });

  it("verified: raw agy settles ask_question turn cleanly so subsequent chat prompts succeed in ACP >= 1.5.29", async () => {
    const client = await spawnRawAgy();
    activeClients.push(client);
    await client.initialize();
    const { sessionId } = await client.newSession();

    // Model is prompted to ask a question
    const p1 = await client.prompt(
      sessionId,
      "Please call the ask_question tool immediately to ask what color I prefer (Red or Blue). Do not generate any other text before calling the tool.",
    );

    // In ACP >= 1.5.29, ask_question completes cleanly with end_turn instead of blocking on request_permission
    const res1 = await client.waitForResponse(p1.id, 45000);
    expect("result" in res1 && res1.result).toBeTruthy();

    // User types a freeform response into chat without deadlocking
    const p2 = await client.prompt(sessionId, "I prefer Green actually, reply with OK Green.");

    const res2 = await client.waitForResponse(p2.id, 45000);
    expect("result" in res2 && res2.result).toBeTruthy();
  }, 90000);

  it("solution: wrapped agy handles ask_question and subsequent freeform user prompt cleanly", async () => {
    const client = await spawnWrapped();
    activeClients.push(client);
    await client.initialize();
    const { sessionId } = await client.newSession();

    const p1 = await client.prompt(
      sessionId,
      "Please call the ask_question tool immediately to ask what color I prefer (Red or Blue). Do not generate any other text before calling the tool.",
    );

    const res1 = await client.waitForResponse(p1.id, 45000);
    expect("result" in res1 && res1.result).toBeTruthy();

    const p2 = await client.prompt(sessionId, "I prefer Green actually, reply with OK Green.");

    const res2 = await client.waitForResponse(p2.id, 45000);
    expect("result" in res2 && res2.result).toBeTruthy();
  }, 90000);
});
