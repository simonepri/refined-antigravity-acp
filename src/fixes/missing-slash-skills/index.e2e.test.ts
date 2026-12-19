import { afterEach, describe, expect, it } from "vitest";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { spawnRawAgy, spawnWrapped, type AcpTestClient } from "../../test-utils/index.js";

interface CommandEntry {
  name?: string;
  [key: string]: unknown;
}

interface UpdatePayload {
  sessionUpdate?: string;
  available_commands_update?: CommandEntry[];
  availableCommands?: CommandEntry[];
  [key: string]: unknown;
}

interface SessionUpdateMessage {
  method?: string;
  params?: {
    update?: UpdatePayload;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

function isAvailableCommandsUpdate(m: unknown): boolean {
  const msg = m as SessionUpdateMessage;
  return (
    msg.method === "session/update" &&
    (msg.params?.update?.sessionUpdate === "available_commands_update" ||
      Boolean(msg.params?.update?.availableCommands))
  );
}

function extractCommandNames(msg: unknown): string[] {
  const update = (msg as SessionUpdateMessage).params?.update;
  const list = update?.availableCommands ?? update?.available_commands_update ?? [];
  return list.map((c) => c.name ?? "").filter(Boolean);
}

describe("missing-slash-skills e2e", () => {
  const activeClients: AcpTestClient[] = [];

  afterEach(async () => {
    while (activeClients.length > 0) {
      const client = activeClients.pop();
      if (client) {
        await client.close().catch(() => {});
      }
    }
  });

  it("verified: raw agy binary natively discovers workspace SKILL.md commands in available_commands_update in ACP >= 1.5.29", async () => {
    const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-skills-raw-"));
    const skillDir = path.join(testDir, ".agents", "skills", "deploy");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: deploy\ndescription: Deploy to production\n---\nDeploy instructions.",
    );

    const rawClient = await spawnRawAgy({ cwd: testDir });
    activeClients.push(rawClient);
    await rawClient.initialize();
    await rawClient.newSession({ cwd: testDir });

    const cmdUpdate = await rawClient.nextMatching(isAvailableCommandsUpdate, 15000);
    const names = extractCommandNames(cmdUpdate);

    expect(names.some((n) => n === "deploy" || n === "/deploy")).toBe(true);
    await rawClient.close();
    fs.rmSync(testDir, { recursive: true, force: true });
  });

  it("solution: wrapped connector passes through native workspace skill commands cleanly", async () => {
    const testDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-skills-wrapped-"));
    const skillDir = path.join(testDir, ".agents", "skills", "deploy");
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(
      path.join(skillDir, "SKILL.md"),
      "---\nname: deploy\ndescription: Deploy to production\n---\nDeploy instructions.",
    );

    const wrappedClient = await spawnWrapped({ cwd: testDir });
    activeClients.push(wrappedClient);
    await wrappedClient.initialize();
    await wrappedClient.newSession({ cwd: testDir });

    const cmdUpdate = await wrappedClient.nextMatching(isAvailableCommandsUpdate, 15000);
    const names = extractCommandNames(cmdUpdate);

    expect(names.some((n) => n === "deploy" || n === "/deploy")).toBe(true);
    await wrappedClient.close();
    fs.rmSync(testDir, { recursive: true, force: true });
  });
});
