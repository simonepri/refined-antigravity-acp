import { afterEach, describe, expect, it } from "vitest";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { agyCommand } from "../../core/command.js";
import { spawnRawAgy, spawnWrapped, type AcpTestClient } from "../../test-utils/index.js";

describe("missing-localharness e2e", () => {
  const activeClients: AcpTestClient[] = [];

  afterEach(async () => {
    while (activeClients.length > 0) {
      const client = activeClients.pop();
      if (client) {
        await client.close().catch(() => {});
      }
    }
  });

  it("verified: raw agy binary runs standalone from isolated directory without sibling localharness in ACP >= 1.5.29", async () => {
    const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-isolated-"));
    const [origBin] = agyCommand();
    const isolatedBin = path.join(isolatedDir, path.basename(origBin));
    fs.copyFileSync(origBin, isolatedBin);
    fs.chmodSync(isolatedBin, 0o755);

    const rawClient = await spawnRawAgy({
      cmd: isolatedBin,
      env: { ANTIGRAVITY_HARNESS_PATH: "" },
    });
    activeClients.push(rawClient);
    await rawClient.initialize();
    const res = await rawClient.newSession();
    expect(res.sessionId).toBeDefined();
    await rawClient.close();
    fs.rmSync(isolatedDir, { recursive: true, force: true });
  });

  it("solution: wrapped connector succeeds cleanly from isolated directory", async () => {
    const isolatedDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-isolated-"));
    const [origBin] = agyCommand();
    const isolatedBin = path.join(isolatedDir, path.basename(origBin));
    fs.copyFileSync(origBin, isolatedBin);
    fs.chmodSync(isolatedBin, 0o755);

    const wrappedClient = await spawnWrapped({
      cmd: isolatedBin,
      env: { ANTIGRAVITY_HARNESS_PATH: "" },
    });
    activeClients.push(wrappedClient);
    await wrappedClient.initialize();
    const res = await wrappedClient.newSession();
    expect(res.sessionId).toBeDefined();
    await wrappedClient.close();
    fs.rmSync(isolatedDir, { recursive: true, force: true });
  });
});
