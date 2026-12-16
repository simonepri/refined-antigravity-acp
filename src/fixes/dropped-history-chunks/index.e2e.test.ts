import { afterEach, describe, expect, it } from "vitest";
import type { AcpStreamMessage, SessionUpdateParams } from "../../core/types.js";
import { spawnRawAgy, spawnWrapped, type AcpTestClient } from "../../test-utils/index.js";

function collectUpdateTexts(messages: AcpStreamMessage[], kind: string): string {
  return messages
    .filter((m) => "method" in m && m.method === "session/update")
    .map((m) => ("params" in m ? (m.params as SessionUpdateParams | undefined)?.update : undefined))
    .filter((u) => u?.sessionUpdate === kind)
    .map((u) => (u?.content as { text?: string } | undefined)?.text ?? "")
    .join("");
}

describe("dropped-history-chunks e2e", () => {
  const activeClients: AcpTestClient[] = [];

  afterEach(async () => {
    while (activeClients.length > 0) {
      const client = activeClients.pop();
      if (client) {
        await client.close().catch(() => {});
      }
    }
  });

  it("verified: raw agy session/load natively replays user and agent message chunks in ACP >= 1.5.29", async () => {
    const setupClient = await spawnRawAgy();
    activeClients.push(setupClient);
    await setupClient.initialize();
    const { sessionId } = await setupClient.newSession();
    const p = await setupClient.prompt(sessionId, "Reply with exactly REPLAY_TOKEN_771");
    await setupClient.waitForResponse(p.id, 45000);
    await setupClient.close();

    const rawClient = await spawnRawAgy();
    activeClients.push(rawClient);
    await rawClient.initialize();

    await rawClient.send({
      jsonrpc: "2.0",
      id: 701,
      method: "session/load",
      params: { sessionId, cwd: process.cwd(), mcpServers: [] },
    } as unknown as AcpStreamMessage);

    await rawClient.waitForResponse(701, 45000);
    const allMsgs = rawClient.allMessages();
    const replayedUser = collectUpdateTexts(allMsgs, "user_message_chunk");
    const replayedAgent = collectUpdateTexts(allMsgs, "agent_message_chunk");

    expect(replayedUser).toContain("REPLAY_TOKEN_771");
    expect(replayedAgent).toContain("REPLAY_TOKEN_771");
    await rawClient.close();
  }, 90000);

  it("solution: wrapped connector passes through native session/load replay cleanly", async () => {
    const setupClient = await spawnWrapped();
    activeClients.push(setupClient);
    await setupClient.initialize();
    const { sessionId } = await setupClient.newSession();
    const p = await setupClient.prompt(sessionId, "Reply with exactly REPLAY_TOKEN_882");
    await setupClient.waitForResponse(p.id, 45000);
    await setupClient.close();

    const wrappedClient = await spawnWrapped();
    activeClients.push(wrappedClient);
    await wrappedClient.initialize();

    await wrappedClient.send({
      jsonrpc: "2.0",
      id: 702,
      method: "session/load",
      params: { sessionId, cwd: process.cwd(), mcpServers: [] },
    } as unknown as AcpStreamMessage);

    await wrappedClient.waitForResponse(702, 45000);
    const allMsgs = wrappedClient.allMessages();
    const replayedUser = collectUpdateTexts(allMsgs, "user_message_chunk");
    const replayedAgent = collectUpdateTexts(allMsgs, "agent_message_chunk");

    expect(replayedUser).toContain("REPLAY_TOKEN_882");
    expect(replayedAgent).toContain("REPLAY_TOKEN_882");
    await wrappedClient.close();
  }, 90000);
});
