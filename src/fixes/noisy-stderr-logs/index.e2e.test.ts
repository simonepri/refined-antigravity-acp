import { afterEach, describe, expect, it } from "vitest";
import { spawnRawAgy, spawnWrapped, type AcpTestClient } from "../../test-utils/index.js";

describe("noisy-stderr-logs e2e", () => {
  const activeClients: AcpTestClient[] = [];

  afterEach(async () => {
    while (activeClients.length > 0) {
      const client = activeClients.pop();
      if (client) {
        await client.close().catch(() => {});
      }
    }
  });

  it("verified: raw agy binary emits zero RAW WS MSG stderr spam in ACP >= 1.5.29", async () => {
    const rawClient = await spawnRawAgy();
    activeClients.push(rawClient);
    await rawClient.initialize();

    const { sessionId } = await rawClient.newSession();
    const p = await rawClient.prompt(sessionId, "Reply with OK");
    await rawClient.waitForResponse(p.id, 45000);

    const lines = rawClient.stderrLines().join("\n");
    expect(lines).not.toMatch(/RAW WS MSG:/);
    await rawClient.close();
  }, 60000);

  it("solution: wrapped connector keeps stderr clean without noisy websocket logs", async () => {
    const client = await spawnWrapped({ env: { REFINED_AGY_TRACE: "0" } });
    activeClients.push(client);
    await client.initialize();

    const { sessionId } = await client.newSession();
    const p = await client.prompt(sessionId, "Reply with OK");
    await client.waitForResponse(p.id, 45000);

    const lines = client.stderrLines().join("\n");
    expect(lines).not.toMatch(/RAW WS MSG:/);
    await client.close();
  }, 60000);
});
