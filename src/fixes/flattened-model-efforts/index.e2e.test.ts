import { afterEach, describe, expect, it } from "vitest";
import { spawnRawAgy, spawnWrapped, type AcpTestClient } from "../../test-utils/index.js";

describe("flattened-model-efforts e2e", () => {
  const activeClients: AcpTestClient[] = [];

  afterEach(async () => {
    while (activeClients.length > 0) {
      const client = activeClients.pop();
      if (client) await client.close().catch(() => {});
    }
  });

  it("problem: raw agy still returns flattened model variants in models.availableModels", async () => {
    const rawClient = await spawnRawAgy();
    activeClients.push(rawClient);
    await rawClient.initialize();
    const res = await rawClient.newSession();

    const models = (res.models as { availableModels?: Array<{ modelId?: string }> }) ?? {};
    const available = models.availableModels ?? [];
    expect(available.length).toBeGreaterThan(0);

    // Raw agy still returns flattened model variants with -high, -low, -medium, -xhigh in models.availableModels
    const hasFlattened = available.some(
      (m) =>
        m.modelId?.endsWith("-high") ||
        m.modelId?.endsWith("-xhigh") ||
        m.modelId?.endsWith("-low") ||
        m.modelId?.endsWith("-medium"),
    );
    expect(hasFlattened).toBe(true);

    await rawClient.close();
  });

  it("solution: wrapped connector collapses models.availableModels and supports set_model and native thought_level", async () => {
    const wrappedClient = await spawnWrapped();
    activeClients.push(wrappedClient);
    await wrappedClient.initialize();
    const res = await wrappedClient.newSession();

    const models = (res.models as { availableModels?: Array<{ modelId?: string }> }) ?? {};
    const available = models.availableModels ?? [];
    expect(available.length).toBeGreaterThan(0);

    // Collapsed models should have clean base IDs without effort suffixes
    const hasFlattened = available.some(
      (m) =>
        m.modelId?.endsWith("-high") ||
        m.modelId?.endsWith("-xhigh") ||
        m.modelId?.endsWith("-low") ||
        m.modelId?.endsWith("-medium"),
    );
    expect(hasFlattened).toBe(false);

    // Base models appear uniquely
    const modelIds = available.map((m) => m.modelId).filter((id): id is string => Boolean(id));
    expect(new Set(modelIds).size).toBe(modelIds.length);
    const targetModel = modelIds.find((id) => id.startsWith("gemini-")) ?? modelIds[0]!;

    // Setting a clean base model ID succeeds through the wrapper
    await wrappedClient.send({
      jsonrpc: "2.0",
      id: 902,
      method: "session/set_model",
      params: { sessionId: res.sessionId, modelId: targetModel },
    });
    const setModelReply = await wrappedClient.waitForResponse(902);
    expect("error" in setModelReply).toBe(false);

    // Verify thought_level / thinking_level is present and not duplicated
    const configOptions =
      (res.configOptions as Array<{ id?: string; options?: Array<{ value?: string }> }>) ?? [];
    const effortOptions = configOptions.filter(
      (o) => o.id === "thinking_level" || o.id === "thought_level",
    );
    expect(effortOptions).toHaveLength(1);

    // Changing thought_level succeeds cleanly
    const effortId = effortOptions[0]?.id ?? "thought_level";
    await wrappedClient.send({
      jsonrpc: "2.0",
      id: 903,
      method: "session/set_config_option",
      params: { sessionId: res.sessionId, configId: effortId, value: "low" },
    });
    const setEffortReply = await wrappedClient.waitForResponse(903);
    expect("error" in setEffortReply).toBe(false);

    await wrappedClient.close();
  });
});
