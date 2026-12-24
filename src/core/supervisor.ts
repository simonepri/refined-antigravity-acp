import { existsSync, statSync } from "node:fs";
import type { ChildProcess } from "node:child_process";
import readline from "node:readline";
import {
  ACP_METHODS,
  STOP_REASONS,
  SESSION_UPDATES,
  RECYCLE_ID_PREFIX,
  RECYCLE_INIT_ID,
  RECYCLE_LOAD_ID,
  RECYCLE_MODE_ID,
  RECYCLE_CONFIG_PREFIX,
  type AcpStreamMessage,
  type CachedSessionMetadata,
  type CoreContext,
  type InboundContext,
  type OutboundContext,
  type StderrContext,
  type SessionCache,
  type SessionUpdateParams,
  type UrlRewriter,
  isJsonRpcResponse,
  isMethod,
} from "./types.js";
import type { AcpPipeline } from "./pipeline.js";
import {
  createSessionCache,
  extractSessionId,
  getSession,
  getOrCreateSession,
  recordAllocatedSessionMeta,
  recordPendingSessionMetadata,
  resolveResponseSession,
  trackPendingRequestSession,
  clearPendingRequestSessions,
} from "./session-cache.js";

import { defaultSpawnProcess, traceAcp, writeJsonMessage } from "./transport.js";
import { getConversationDbPath } from "../fixes/orphaned-checkpoints/index.js";

export {
  RECYCLE_ID_PREFIX,
  RECYCLE_INIT_ID,
  RECYCLE_LOAD_ID,
  RECYCLE_MODE_ID,
  RECYCLE_CONFIG_PREFIX,
};

export const DEFAULT_RECYCLE_TIMEOUT_MS = 180_000;
export const DEFAULT_RECYCLE_SPAWN_ATTEMPTS = 3;
export const DEFAULT_RECYCLE_RETRY_DELAY_MS = 500;
export const DEFAULT_PROMPT_SETTLE_TIMEOUT_MS = 0;
export const LOAD_TIMEOUT_PER_MB_MS = 500;

export function computeSessionLoadTimeout(
  sessionId: string,
  baseTimeoutMs: number = DEFAULT_RECYCLE_TIMEOUT_MS,
  customDbPath?: string,
): number {
  try {
    const dbPath = customDbPath ?? getConversationDbPath(sessionId);
    if (existsSync(dbPath)) {
      const stats = statSync(dbPath);
      const sizeMb = stats.size / (1024 * 1024);
      const additionalMs = Math.round(sizeMb * LOAD_TIMEOUT_PER_MB_MS);
      return Math.max(baseTimeoutMs, baseTimeoutMs + additionalMs);
    }
  } catch {
    // If db stats cannot be read, fall back to base timeout
  }
  return baseTimeoutMs;
}

function parseEnvMs(val: string | undefined, defaultMs: number): number {
  if (!val) return defaultMs;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : defaultMs;
}

function extractModeId(modeId?: string, meta?: unknown): string | undefined {
  if (modeId !== undefined) return modeId;
  if (meta && typeof meta === "object" && "modeId" in meta) {
    const val = (meta as { modeId?: unknown }).modeId;
    return typeof val === "string" ? val : undefined;
  }
  return undefined;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function isUsageUpdate(msg: AcpStreamMessage): boolean {
  if (!("method" in msg) || msg.method !== ACP_METHODS.SESSION_UPDATE) return false;
  const update = (msg.params as SessionUpdateParams | undefined)?.update;
  return update?.sessionUpdate === SESSION_UPDATES.USAGE_UPDATE;
}

function isNonTerminalActivity(msg: AcpStreamMessage): boolean {
  if (!("method" in msg) || msg.method !== ACP_METHODS.SESSION_UPDATE) return false;
  const update = (msg.params as SessionUpdateParams | undefined)?.update;
  if (!update) return false;
  const k = update.sessionUpdate;
  return (
    k === SESSION_UPDATES.TOOL_CALL ||
    k === SESSION_UPDATES.TOOL_CALL_UPDATE ||
    k === SESSION_UPDATES.AGENT_MESSAGE_CHUNK ||
    k === SESSION_UPDATES.AGENT_THOUGHT_CHUNK
  );
}

export const AGENT_CONNECTION_LOST_PATTERN =
  /agent connection (was )?lost|failed to rebuild agent/i;

function isAgentConnectionLostChunk(msg: AcpStreamMessage): boolean {
  if (!("method" in msg) || msg.method !== ACP_METHODS.SESSION_UPDATE) return false;
  const update = (msg.params as SessionUpdateParams | undefined)?.update;
  const text =
    update?.sessionUpdate === SESSION_UPDATES.AGENT_MESSAGE_CHUNK
      ? (update as { content?: { text?: string } }).content?.text
      : undefined;
  return typeof text === "string" && AGENT_CONNECTION_LOST_PATTERN.test(text);
}

interface PendingInternalRequest {
  resolve: (msg: AcpStreamMessage) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

export interface SupervisorOptions {
  cmd: string;
  args: string[];
  initialChild: ChildProcess;
  pipeline: AcpPipeline;
  sessionCache?: SessionCache | undefined;
  proxies?: UrlRewriter | undefined;
  spawnProcess?:
    | ((cmd: string, args: string[]) => ChildProcess | Promise<ChildProcess>)
    | undefined;
  recycleTimeoutMs?: number | undefined;
  /** Total spawn+resync attempts per recycle before giving up (including the first). */
  recycleSpawnAttempts?: number | undefined;
  /** Delay between failed respawn attempts. */
  recycleRetryDelayMs?: number | undefined;
  /** Watchdog timeout in ms to synthesize terminal prompt response when upstream hangs after usage_update. */
  promptSettlementTimeoutMs?: number | undefined;
  customDbPathGetter?: ((sessionId: string) => string) | undefined;
}

export class ProcessSupervisor implements CoreContext {
  public currentChild: ChildProcess;
  public isRecycling = false;
  public isClosed = false;
  public readonly sessionCache: SessionCache;
  public proxies?: UrlRewriter | undefined;
  public readonly pipeline: AcpPipeline;

  private readonly cmd: string;
  private readonly args: string[];
  private readonly spawnFn: (cmd: string, args: string[]) => ChildProcess | Promise<ChildProcess>;
  private readonly recycleTimeoutMs: number;
  private readonly recycleSpawnAttempts: number;
  private readonly recycleRetryDelayMs: number;
  private readonly promptSettlementTimeoutMs: number;
  private readonly customDbPathGetter?: ((sessionId: string) => string) | undefined;
  private readonly promptSettlementTimers = new Map<string, NodeJS.Timeout>();
  private readonly activePrompts = new Map<string, string | number>();
  private readonly pendingRequests = new Map<string | number, PendingInternalRequest>();
  private readonly suppressedResponseIds = new Set<string | number>();
  private activeRecycle: Promise<void> | null = null;
  private inboundQueue: Promise<void> = Promise.resolve();
  private rlOut: readline.Interface | null = null;
  private rlErr: readline.Interface | null = null;
  private readableController: ReadableStreamDefaultController<AcpStreamMessage> | null = null;
  private readonly baseContext: CoreContext;
  private readonly stderrContext: StderrContext;

  constructor(options: SupervisorOptions) {
    this.cmd = options.cmd;
    this.args = options.args;
    this.currentChild = options.initialChild;
    this.pipeline = options.pipeline;
    this.sessionCache = options.sessionCache ?? createSessionCache();
    this.proxies = options.proxies;
    this.spawnFn =
      options.spawnProcess ?? ((cmd, args) => defaultSpawnProcess(cmd, args, this.pipeline));
    this.recycleTimeoutMs =
      options.recycleTimeoutMs ??
      parseEnvMs(process.env.REFINED_AGY_RECYCLE_TIMEOUT_MS, DEFAULT_RECYCLE_TIMEOUT_MS);
    this.recycleSpawnAttempts = options.recycleSpawnAttempts ?? DEFAULT_RECYCLE_SPAWN_ATTEMPTS;
    this.recycleRetryDelayMs = options.recycleRetryDelayMs ?? DEFAULT_RECYCLE_RETRY_DELAY_MS;
    this.promptSettlementTimeoutMs =
      options.promptSettlementTimeoutMs ??
      parseEnvMs(
        process.env.REFINED_AGY_PROMPT_SETTLE_TIMEOUT_MS,
        DEFAULT_PROMPT_SETTLE_TIMEOUT_MS,
      );
    this.customDbPathGetter = options.customDbPathGetter;

    this.baseContext = {
      sessionCache: this.sessionCache,
      forwardInbound: (m: AcpStreamMessage) => {
        void this.forwardInboundFromContext(m);
      },
      writeToChild: (m: AcpStreamMessage) => this.writeToChild(m),
      sendInternalRequest: (m: AcpStreamMessage, t?: number) => this.sendInternalRequest(m, t),
      triggerRecycle: (s: CachedSessionMetadata) => this.triggerRecycle(s),
      declareHang: (s: string, p: string | number, r: string) => this.declareHang(s, p, r),
    };
    Object.defineProperty(this.baseContext, "proxies", {
      get: () => this.proxies,
      enumerable: true,
      configurable: true,
    });
    this.stderrContext = this.baseContext;

    this.bindChild(this.currentChild);
  }

  private async forwardInboundFromContext(msg: AcpStreamMessage): Promise<void> {
    if ((msg as { _raw?: boolean })._raw) {
      delete (msg as { _raw?: boolean })._raw;
      this.forwardInbound(msg);
      return;
    }
    if (!isMethod(msg, ACP_METHODS.SESSION_UPDATE)) {
      this.forwardInbound(msg);
      return;
    }
    const sessionId = extractSessionId(msg);
    const session = sessionId ? getSession(this.sessionCache, sessionId) : undefined;
    const context = this.createContext(session);
    try {
      const messages = await this.pipeline.applyInbound(msg, context);
      for (const m of messages) {
        this.forwardInbound(m);
      }
    } catch (err) {
      console.error(
        "[refined-antigravity-acp] Context inbound handling failed; forwarding raw message:",
        err,
      );
      this.forwardInbound(msg);
    }
  }

  setController(controller: ReadableStreamDefaultController<AcpStreamMessage>): void {
    this.readableController = controller;
  }

  forwardInbound(msg: AcpStreamMessage): void {
    try {
      this.readableController?.enqueue(msg);
    } catch {
      // Controller may already be closed
    }
  }

  async writeToChild(msg: AcpStreamMessage): Promise<void> {
    if (this.activeRecycle) {
      await this.activeRecycle;
    }
    if (this.isClosed) return;
    traceAcp("client->agy", msg);
    await writeJsonMessage(this.currentChild, msg);
  }

  declareHang(sessionId: string, promptId: string | number, reason: string): void {
    console.error(
      `[refined-antigravity-acp] Session ${sessionId} hung on prompt ${promptId} (${reason}); emitting synthetic end_turn & scheduling recycle`,
    );
    if (this.suppressedResponseIds.size >= 1000) {
      const oldest = this.suppressedResponseIds.keys().next().value;
      if (oldest !== undefined) this.suppressedResponseIds.delete(oldest);
    }
    this.suppressedResponseIds.add(promptId);
    const session = getOrCreateSession(this.sessionCache, sessionId);
    session.needsRecycle = true;

    const syntheticMsg = {
      jsonrpc: "2.0",
      id: promptId,
      result: { stopReason: STOP_REASONS.END_TURN },
    } as unknown as AcpStreamMessage;

    this.forwardInbound(syntheticMsg);
  }

  private clearPromptSettlementTimer(sessionId: string): void {
    const timer = this.promptSettlementTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.promptSettlementTimers.delete(sessionId);
    }
  }

  private clearAllPromptSettlementTimers(): void {
    for (const timer of this.promptSettlementTimers.values()) {
      clearTimeout(timer);
    }
    this.promptSettlementTimers.clear();
    this.activePrompts.clear();
  }

  private armPromptSettlementWatchdog(sessionId: string): void {
    if (this.promptSettlementTimeoutMs <= 0) return;
    const promptId = this.activePrompts.get(sessionId);
    if (promptId === undefined) return;

    this.clearPromptSettlementTimer(sessionId);

    const timer = setTimeout(() => {
      this.promptSettlementTimers.delete(sessionId);
      this.settleHungPrompt(sessionId, promptId);
    }, this.promptSettlementTimeoutMs);

    this.promptSettlementTimers.set(sessionId, timer);
  }

  private settleHungPrompt(sessionId: string, promptId: string | number): void {
    const currentActivePromptId = this.activePrompts.get(sessionId);
    if (currentActivePromptId !== promptId) return;

    this.activePrompts.delete(sessionId);
    if (this.suppressedResponseIds.size >= 1000) {
      const oldest = this.suppressedResponseIds.keys().next().value;
      if (oldest !== undefined) this.suppressedResponseIds.delete(oldest);
    }
    this.suppressedResponseIds.add(promptId);

    console.error(
      `[refined-antigravity-acp] Prompt ${promptId} for session ${sessionId} settled via timeout after usage_update`,
    );

    const syntheticMsg = {
      jsonrpc: "2.0",
      id: promptId,
      result: { stopReason: STOP_REASONS.END_TURN },
    } as unknown as AcpStreamMessage;

    const session = getSession(this.sessionCache, sessionId);
    const context = this.createContext(session);
    const turnEndMessages = this.pipeline.applyTurnEnd(sessionId, context);
    for (const m of turnEndMessages) {
      this.forwardInbound(m);
    }

    this.forwardInbound(syntheticMsg);
  }

  async triggerRecycle(session: CachedSessionMetadata): Promise<void> {
    if (this.activeRecycle) {
      await this.activeRecycle;
      return;
    }
    this.activeRecycle = this.recycleProcess(session);
    try {
      await this.activeRecycle;
    } finally {
      this.activeRecycle = null;
    }
  }

  sendInternalRequest(
    msg: AcpStreamMessage,
    timeoutMs: number = this.recycleTimeoutMs,
  ): Promise<AcpStreamMessage> {
    const id = (msg as { id?: string | number }).id;
    if (id === undefined || id === null) {
      return Promise.reject(new Error("Internal request missing id"));
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(
          new Error(
            `Internal request ${String((msg as { method?: unknown }).method)} (${id}) timed out after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);

      this.pendingRequests.set(id, { resolve, reject, timer });

      if (!this.currentChild.stdin?.writable) {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        reject(new Error("Child stdin not writable for internal request"));
        return;
      }

      writeJsonMessage(this.currentChild, msg).catch((err) => {
        clearTimeout(timer);
        this.pendingRequests.delete(id);
        reject(err);
      });
    });
  }

  private tryHandleInternalRecycle(msg: AcpStreamMessage): boolean {
    if (!("id" in msg) || msg.id === null || msg.id === undefined) return false;
    const idStr = String(msg.id);
    if (!idStr.startsWith(RECYCLE_ID_PREFIX)) return false;

    const pending = this.pendingRequests.get(msg.id);
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingRequests.delete(msg.id);
      if ("error" in msg && msg.error) {
        pending.reject(new Error(msg.error.message || "Recycle request failed"));
      } else {
        pending.resolve(msg);
      }
    }
    return true;
  }

  private tryHandleSuppressedResponse(msg: AcpStreamMessage): boolean {
    if (!isJsonRpcResponse(msg)) return false;
    if (this.suppressedResponseIds.has(msg.id)) {
      this.suppressedResponseIds.delete(msg.id);
      console.error(`[refined-antigravity-acp] Dropped late response for hung prompt ${msg.id}`);
      return true;
    }
    return false;
  }

  private createContext(
    session?: CachedSessionMetadata,
    proxies?: UrlRewriter,
    isRecycling?: boolean,
  ): InboundContext & OutboundContext {
    return {
      ...this.baseContext,
      proxies: proxies ?? this.proxies,
      session,
      isRecycling,
    };
  }

  private recordOutboundSessionNew(msg: AcpStreamMessage): void {
    if (!("id" in msg) || msg.id === null || msg.id === undefined) return;
    const p = (
      msg as {
        params?: {
          cwd?: string;
          modeId?: string;
          _meta?: unknown;
          mcpServers?: unknown[];
        };
      }
    ).params;
    if (!p) return;
    const pending = this.sessionCache.pendingSessionMetadata.get(msg.id) ?? {};
    if (p.cwd !== undefined) pending.cwd = p.cwd;
    if (p._meta !== undefined) pending._meta = p._meta;
    if (p.modeId !== undefined) pending.lastModeId = p.modeId;
    if (p.mcpServers !== undefined) pending.mcpServers = p.mcpServers;
    recordPendingSessionMetadata(this.sessionCache, msg.id, pending);
  }

  private recordOutboundSessionRestore(msg: AcpStreamMessage): void {
    const p = (
      msg as {
        params?: {
          sessionId?: string;
          cwd?: string;
          modeId?: string;
          _meta?: unknown;
          mcpServers?: unknown[];
        };
      }
    ).params;
    if (!p?.sessionId) return;
    const session = getOrCreateSession(this.sessionCache, p.sessionId);
    if (p.cwd !== undefined) session.cwd = p.cwd;
    if (p._meta !== undefined) session._meta = p._meta;
    if (p.mcpServers !== undefined) session.mcpServers = p.mcpServers;
    const mode = extractModeId(p.modeId, p._meta);
    if (mode !== undefined) session.lastModeId = mode;
  }

  private recordOutboundSetMode(msg: AcpStreamMessage): void {
    const p = (msg as { params?: { sessionId?: string; modeId?: string } }).params;
    if (p?.sessionId && p.modeId) {
      getOrCreateSession(this.sessionCache, p.sessionId).lastModeId = p.modeId;
    }
  }

  private recordOutboundSetConfigOption(msg: AcpStreamMessage): void {
    const p = (
      msg as { params?: { sessionId?: string; configId?: string; value?: unknown; type?: string } }
    ).params;
    if (p?.sessionId && p.configId) {
      getOrCreateSession(this.sessionCache, p.sessionId).lastConfigOptions.set(p.configId, {
        value: p.value,
        type: p.type,
      });
    }
  }

  private handleSessionLifecycleMetadata(msg: AcpStreamMessage): void {
    if (!("method" in msg)) return;
    const isClose = msg.method === ACP_METHODS.SESSION_CLOSE;
    const isDelete = msg.method === ACP_METHODS.SESSION_DELETE;
    if (!isClose && !isDelete) return;
    const p = (msg as { params?: { sessionId?: string } }).params;
    if (p?.sessionId) {
      this.clearPromptSettlementTimer(p.sessionId);
      this.activePrompts.delete(p.sessionId);
      this.sessionCache.sessions.delete(p.sessionId);
    }
  }

  private recordOutboundPrompt(msg: AcpStreamMessage): void {
    const p = msg as { id?: string | number; params?: { sessionId?: string } };
    if (p.id !== undefined && p.params?.sessionId) {
      this.clearPromptSettlementTimer(p.params.sessionId);
      this.activePrompts.set(p.params.sessionId, p.id);
    }
  }

  private recordOutboundCancel(msg: AcpStreamMessage): void {
    const p = (msg as { params?: { sessionId?: string } }).params;
    if (p?.sessionId) {
      this.clearPromptSettlementTimer(p.sessionId);
      this.activePrompts.delete(p.sessionId);
    }
  }

  private recordOutboundMetadata(msg: AcpStreamMessage): void {
    if (!("method" in msg)) return;
    const handlers: Record<string, (m: AcpStreamMessage) => void> = {
      [ACP_METHODS.INITIALIZE]: (m) => {
        this.sessionCache.cachedInitializeParams = (m as { params?: unknown }).params;
      },
      [ACP_METHODS.SESSION_NEW]: (m) => this.recordOutboundSessionNew(m),
      [ACP_METHODS.SESSION_LOAD]: (m) => this.recordOutboundSessionRestore(m),
      [ACP_METHODS.SESSION_RESUME]: (m) => this.recordOutboundSessionRestore(m),
      [ACP_METHODS.SESSION_FORK]: (m) => this.recordOutboundSessionNew(m),
      [ACP_METHODS.SESSION_PROMPT]: (m) => this.recordOutboundPrompt(m),
      [ACP_METHODS.SESSION_CANCEL]: (m) => this.recordOutboundCancel(m),
      [ACP_METHODS.SESSION_SET_MODE]: (m) => this.recordOutboundSetMode(m),
      [ACP_METHODS.SESSION_SET_CONFIG_OPTION]: (m) => this.recordOutboundSetConfigOption(m),
      [ACP_METHODS.SESSION_CLOSE]: (m) => this.handleSessionLifecycleMetadata(m),
      [ACP_METHODS.SESSION_DELETE]: (m) => this.handleSessionLifecycleMetadata(m),
    };
    handlers[msg.method]?.(msg);
  }

  private trackPendingRequestSession(msg: AcpStreamMessage, sessionId?: string): void {
    if (!sessionId || !("id" in msg) || msg.id === null || msg.id === undefined) return;
    trackPendingRequestSession(this.sessionCache, msg.id, sessionId);
  }

  private rejectOutboundRequest(msg: AcpStreamMessage, message: string): void {
    if ("id" in msg && msg.id !== undefined && msg.id !== null) {
      this.forwardInbound({
        jsonrpc: "2.0",
        id: msg.id,
        error: {
          code: -32603,
          message,
        },
      });
    }
  }

  private async prepareOutboundSession(
    msg: AcpStreamMessage,
    session?: CachedSessionMetadata,
  ): Promise<boolean> {
    if (this.activeRecycle) {
      await this.activeRecycle.catch(() => {});
      if (this.isClosed) return false;
    }
    if (session?.needsRecycle) {
      const recycleError: unknown = await this.triggerRecycle(session).catch((err: unknown) => err);
      if (session?.needsRecycle) {
        const reason = errorMessage(recycleError);
        this.rejectOutboundRequest(
          msg,
          `Agent process recovery failed for session ${session.sessionId}: ${reason}. ` +
            "Send the prompt again to reload the agent.",
        );
        return false;
      }
    }
    if (!this.currentChild?.stdin?.writable) {
      this.rejectOutboundRequest(msg, "Agent process is not running. Please restart the session.");
      return false;
    }
    return !this.isClosed;
  }

  async handleOutbound(msg: AcpStreamMessage, proxies?: UrlRewriter): Promise<void> {
    if (this.isClosed) return;
    if (proxies && !this.proxies) this.proxies = proxies;

    this.recordOutboundMetadata(msg);
    const sessionId = extractSessionId(msg);
    const session = getSession(this.sessionCache, sessionId);
    const ready = await this.prepareOutboundSession(msg, session);
    if (!ready) return;

    const context = this.createContext(session, proxies);
    const transformed = await this.pipeline.applyOutbound(msg, context);
    if (transformed === null) return;

    this.trackPendingRequestSession(msg, sessionId);
    await this.writeToChild(transformed);
  }

  private recordInboundSessionAllocation(msg: AcpStreamMessage): void {
    if (!("result" in msg) || !msg.result || typeof msg.result !== "object") return;
    const res = msg.result as { sessionId?: unknown };
    if (
      typeof res.sessionId === "string" &&
      "id" in msg &&
      msg.id !== null &&
      msg.id !== undefined
    ) {
      recordAllocatedSessionMeta(msg.id, res.sessionId, this.sessionCache);
    }
  }

  private clearActivePromptByMsg(msg: AcpStreamMessage): void {
    if (!("id" in msg) || msg.id === null || msg.id === undefined) return;
    const msgId = msg.id;
    for (const [sId, pId] of this.activePrompts.entries()) {
      if (pId === msgId) {
        this.clearPromptSettlementTimer(sId);
        this.activePrompts.delete(sId);
      }
    }
  }

  private handleInboundPromptSettlement(
    msg: AcpStreamMessage,
    sessionId: string | undefined,
  ): void {
    if (sessionId && isUsageUpdate(msg)) {
      this.armPromptSettlementWatchdog(sessionId);
    }
    if (sessionId && isNonTerminalActivity(msg)) {
      this.clearPromptSettlementTimer(sessionId);
    }
    if ("result" in msg || "error" in msg) {
      this.clearActivePromptByMsg(msg);
    }
  }

  private async dispatchInboundPipeline(
    msg: AcpStreamMessage,
    sessionId: string | undefined,
    context: InboundContext,
  ): Promise<void> {
    try {
      this.handleInboundPromptSettlement(msg, sessionId);
      if (sessionId && isAgentConnectionLostChunk(msg)) {
        const session = getOrCreateSession(this.sessionCache, sessionId);
        session.needsRecycle = true;
      }

      const messages = await this.pipeline.applyInbound(msg, context);
      for (const m of messages) this.forwardInbound(m);

      if ("result" in msg && sessionId) {
        const turnEndMessages = this.pipeline.applyTurnEnd(sessionId, context);
        for (const m of turnEndMessages) this.forwardInbound(m);
      }
    } catch (err) {
      console.error(
        "[refined-antigravity-acp] Inbound handling failed; forwarding raw message:",
        err,
      );
      this.forwardInbound(msg);
    }
  }

  async handleStdoutLine(line: string): Promise<void> {
    if (this.isClosed) return;
    let msg: AcpStreamMessage;
    try {
      msg = JSON.parse(line) as AcpStreamMessage;
    } catch {
      return;
    }
    traceAcp("agy->client", msg);
    if (this.tryHandleInternalRecycle(msg) || this.tryHandleSuppressedResponse(msg)) return;
    if (this.isRecycling) return;

    const responseSessionId = resolveResponseSession(msg, this.sessionCache);
    const sessionId = responseSessionId ?? extractSessionId(msg);
    this.recordInboundSessionAllocation(msg);
    const session = getSession(this.sessionCache, sessionId);

    const context = this.createContext(session, undefined, this.isRecycling);
    await this.dispatchInboundPipeline(msg, sessionId, context);
  }

  /**
   * Handles child stdout lines one at a time. Inbound fixes settle at different
   * speeds, so concurrent handling lets a prompt result overtake the updates
   * emitted before it. Lines received while recycling bypass the queue: inbound
   * fixes may await a recycle, which needs the new child's internal replies, and
   * every other line is dropped while recycling anyway.
   */
  private enqueueStdoutLine(line: string): void {
    const handle = (): Promise<void> =>
      this.handleStdoutLine(line).catch((err) => {
        console.error("[refined-antigravity-acp] Error in handleStdoutLine:", err);
      });
    if (this.isRecycling) {
      void handle();
      return;
    }
    this.inboundQueue = this.inboundQueue.then(handle);
  }

  handleStderrLine(line: string): void {
    const suppressed = this.pipeline.applyStderrLine(line, this.stderrContext);
    if (!suppressed) {
      process.stderr.write(line + "\n");
    }
  }

  private bindChild(child: ChildProcess): void {
    if (child.stdout) {
      this.rlOut = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      this.rlOut.on("line", (line) => this.enqueueStdoutLine(line));
    }

    if (child.stderr) {
      this.rlErr = readline.createInterface({ input: child.stderr, crlfDelay: Infinity });
      this.rlErr.on("line", (line) => this.handleStderrLine(line));
    }

    child.on("close", () => {
      if (this.currentChild === child) this.handleChildClose();
    });
    child.on("error", (err) => {
      if (this.currentChild === child) this.handleChildClose(err);
    });
  }

  private rejectPendingRequests(err?: Error): void {
    const error = err ?? new Error("Child process closed");
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingRequests.clear();
    this.suppressedResponseIds.clear();
    clearPendingRequestSessions(this.sessionCache);
  }

  private closeController(err?: Error): void {
    try {
      if (err) this.readableController?.error(err);
      else this.readableController?.close();
    } catch {
      // Controller may already be closed
    }
  }

  private handleChildClose(err?: Error): void {
    if (this.isRecycling || this.isClosed) return;

    this.isClosed = true;
    this.pipeline.dispose();
    this.rlErr?.close();
    this.rlOut?.close();
    this.clearAllPromptSettlementTimers();
    this.rejectPendingRequests(err);
    this.closeController(err);
  }

  private async resyncSessionLoad(
    session: CachedSessionMetadata,
    context: OutboundContext,
  ): Promise<void> {
    const loadParams: Record<string, unknown> = {
      sessionId: session.sessionId,
      mcpServers: session.mcpServers ?? [],
    };
    if (session.cwd !== undefined) loadParams.cwd = session.cwd;
    if (session._meta !== undefined) loadParams._meta = session._meta;

    const loadMsg = {
      jsonrpc: "2.0",
      id: RECYCLE_LOAD_ID,
      method: ACP_METHODS.SESSION_LOAD,
      params: loadParams,
    } as unknown as AcpStreamMessage;

    const transformedLoad = await this.pipeline.applyOutbound(loadMsg, context);
    const customDbPath = this.customDbPathGetter
      ? this.customDbPathGetter(session.sessionId)
      : undefined;
    const loadTimeoutMs = computeSessionLoadTimeout(
      session.sessionId,
      this.recycleTimeoutMs,
      customDbPath,
    );
    await this.sendInternalRequest(transformedLoad ?? loadMsg, loadTimeoutMs);
  }

  private async resyncSessionMode(
    session: CachedSessionMetadata,
    context: OutboundContext,
  ): Promise<void> {
    if (!session.lastModeId) return;
    const modeMsg = {
      jsonrpc: "2.0",
      id: RECYCLE_MODE_ID,
      method: ACP_METHODS.SESSION_SET_MODE,
      params: { sessionId: session.sessionId, modeId: session.lastModeId },
    } as unknown as AcpStreamMessage;
    const transformedMode = await this.pipeline.applyOutbound(modeMsg, context);
    try {
      await this.sendInternalRequest(transformedMode ?? modeMsg);
    } catch (err) {
      // edge case: the session is already loaded, so a rejected mode must not fail the recycle.
      console.error(
        `[refined-antigravity-acp] Ignoring session/set_mode replay failure for ${session.sessionId}:`,
        err,
      );
    }
  }

  private async resyncSessionConfig(
    session: CachedSessionMetadata,
    context: OutboundContext,
  ): Promise<void> {
    if (!session.lastConfigOptions) return;
    for (const [configId, opt] of session.lastConfigOptions.entries()) {
      const configParams: Record<string, unknown> = {
        sessionId: session.sessionId,
        configId,
        value: opt.value,
      };
      if (opt.type !== undefined) configParams.type = opt.type;
      const cfgMsg = {
        jsonrpc: "2.0",
        id: `${RECYCLE_CONFIG_PREFIX}${configId}`,
        method: ACP_METHODS.SESSION_SET_CONFIG_OPTION,
        params: configParams,
      } as unknown as AcpStreamMessage;
      const transformedCfg = await this.pipeline.applyOutbound(cfgMsg, context);
      try {
        await this.sendInternalRequest(transformedCfg ?? cfgMsg);
      } catch (err) {
        // edge case: the session is already loaded, so a rejected option must not fail the recycle.
        console.error(
          `[refined-antigravity-acp] Ignoring session/set_config_option replay failure for ${session.sessionId} (${configId}):`,
          err,
        );
      }
    }
  }

  private async performResync(
    session: CachedSessionMetadata,
    newChild: ChildProcess,
  ): Promise<void> {
    const initParams = this.sessionCache.cachedInitializeParams ?? {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "refined-antigravity-acp", version: "0.2.0" },
    };

    const context = this.createContext(session);
    const initMsg = {
      jsonrpc: "2.0",
      id: RECYCLE_INIT_ID,
      method: "initialize",
      params: initParams,
    } as unknown as AcpStreamMessage;
    const transformedInit = await this.pipeline.applyOutbound(initMsg, context);
    await this.sendInternalRequest(transformedInit ?? initMsg);

    await this.pipeline.applyRecycle(session, newChild, this);

    await this.resyncSessionLoad(session, context);
    await this.resyncSessionMode(session, context);
    await this.resyncSessionConfig(session, context);
  }

  private killChildProcess(child: ChildProcess): void {
    try {
      if (child.pid) {
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      } else {
        child.kill("SIGKILL");
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ESRCH") {
        throw err;
      }
    }
  }

  private async cleanupOldChild(): Promise<void> {
    const oldChild = this.currentChild;
    if (oldChild) {
      oldChild.removeAllListeners("close");
      oldChild.removeAllListeners("error");
    }
    this.rlOut?.close();
    this.rlErr?.close();
    this.rlOut = null;
    this.rlErr = null;
    if (oldChild && oldChild.exitCode === null && oldChild.signalCode === null) {
      this.killChildProcess(oldChild);
      await new Promise<void>((resolve) => {
        if (oldChild.exitCode !== null || oldChild.signalCode !== null) return resolve();
        const timer = setTimeout(resolve, 300);
        oldChild.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    this.suppressedResponseIds.clear();
    clearPendingRequestSessions(this.sessionCache);
    this.clearAllPromptSettlementTimers();
  }

  async recycleProcess(session: CachedSessionMetadata): Promise<void> {
    this.isRecycling = true;

    let lastErr: unknown;
    for (let attempt = 1; attempt <= this.recycleSpawnAttempts; attempt++) {
      await this.cleanupOldChild();
      try {
        const newChild = await this.spawnFn(this.cmd, this.args);
        this.currentChild = newChild;
        this.bindChild(newChild);

        await this.performResync(session, newChild);

        session.needsRecycle = false;
        this.isRecycling = false;
        return;
      } catch (err) {
        lastErr = err;
        const attemptsLeft = this.recycleSpawnAttempts - attempt;
        console.error(
          `[refined-antigravity-acp] Process recycle attempt ${attempt}/${this.recycleSpawnAttempts} failed` +
            (attemptsLeft > 0
              ? `; retrying in ${this.recycleRetryDelayMs}ms (${attemptsLeft} attempt(s) left):`
              : ", no attempts left:"),
          err,
        );
        if (attemptsLeft > 0) {
          await delay(this.recycleRetryDelayMs);
        }
      }
    }

    this.isRecycling = false;
    this.failRecycle(session, lastErr);
  }

  /**
   * Cleans up after all recycle attempts fail: kills the child, rejects the active
   * prompt with the underlying reason, and escalates. Escalation closes the whole
   * ACP stream, so every session multiplexed on this process goes down with it —
   * correct for one-process-per-session hosts, disruptive for clients that share an
   * agent process across sessions.
   */
  private failRecycle(session: CachedSessionMetadata, err: unknown): never {
    if (this.currentChild) {
      this.currentChild.removeAllListeners("close");
      this.currentChild.removeAllListeners("error");
      if (this.currentChild.exitCode === null && this.currentChild.signalCode === null) {
        this.killChildProcess(this.currentChild);
      }
    }

    const reason = errorMessage(err);
    const errorObj = new Error(
      `Process recycle for session ${session.sessionId} failed after ${this.recycleSpawnAttempts} attempt(s): ${reason}`,
    );
    console.error(`[refined-antigravity-acp] ${errorObj.message}`);
    this.scheduleHostRecovery();
    throw errorObj;
  }

  /**
   * Closes the ACP stream so the host performs the cold agent reload it already
   * does for a crashed child. Deferred one macrotask: the rejection queued by
   * prepareOutboundSession is delivered before the stream ends. The callback's
   * isClosed check makes a repeated schedule a no-op.
   */
  private scheduleHostRecovery(): void {
    setTimeout(() => {
      if (this.isClosed) return;
      console.error(
        "[refined-antigravity-acp] Recycle failed; closing the ACP stream so the host reloads the agent",
      );
      this.close();
    }, 0);
  }

  close(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.pipeline.dispose();
    this.rlErr?.close();
    this.rlOut?.close();
    this.currentChild.stdin?.end();
    if (!this.currentChild.killed) {
      this.currentChild.kill("SIGTERM");
    }
    this.clearAllPromptSettlementTimers();
    this.rejectPendingRequests(new Error("Supervisor closed"));
    this.closeController();
  }

  abort(): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.pipeline.dispose();
    this.rlErr?.close();
    this.rlOut?.close();
    this.currentChild.stdin?.end();
    if (!this.currentChild.killed) {
      this.currentChild.kill("SIGKILL");
    }
    this.clearAllPromptSettlementTimers();
    this.rejectPendingRequests(new Error("Supervisor aborted"));
    this.closeController();
  }

  createStreams(): {
    readable: ReadableStream<AcpStreamMessage>;
    writable: WritableStream<AcpStreamMessage>;
  } {
    const readable = new ReadableStream<AcpStreamMessage>({
      start: (controller) => {
        this.setController(controller);
      },
      cancel: () => {
        this.close();
      },
    });

    const writable = new WritableStream<AcpStreamMessage>({
      write: async (msg) => {
        await this.handleOutbound(msg);
      },
      close: () => {
        this.close();
      },
      abort: () => {
        this.abort();
      },
    });

    return { readable, writable };
  }
}
