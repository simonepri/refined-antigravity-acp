/**
 * Problem:
 * When tool execution is backgrounded or turns complete without an explicit terminal tool update,
 * upstream `agy_acp_server` never emits a `tool_call_update` with `status: "completed"`,
 * causing editor client interfaces to display an infinite active running spinner.
 *
 * Solution:
 * Tracks active in-flight tool calls, auto-completing backgrounded commands and flushing any
 * remaining dangling tool calls immediately upon assistant text streaming or turn completion.
 */

import { randomUUID } from "node:crypto";
import {
  ACP_METHODS,
  SESSION_UPDATES,
  isMethod,
  type AcpFix,
  type AcpStreamMessage,
  type InboundContext,
  type OutboundContext,
  type SessionUpdateParams,
  type SessionUpdatePayload,
} from "../../core/types.js";
import { extractSessionId } from "../../core/session-cache.js";
import { deriveToolTitle } from "../dropped-history-chunks/index.js";

function isBackgroundedOutput(output: unknown): boolean {
  if (typeof output === "string") {
    return output.includes("is running as a background task");
  }
  if (output && typeof output === "object") {
    try {
      return JSON.stringify(output).includes("is running as a background task");
    } catch {
      return false;
    }
  }
  return false;
}

function createToolCompletionMessage(sessionId: string, toolCallId: string): AcpStreamMessage {
  return {
    jsonrpc: "2.0",
    method: ACP_METHODS.SESSION_UPDATE,
    params: {
      sessionId,
      update: {
        sessionUpdate: SESSION_UPDATES.TOOL_CALL_UPDATE,
        toolCallId,
        status: "completed",
      },
    },
  };
}

const DEFAULT_STREAM_IDLE_MS = 200;

export interface DanglingToolCallsOptions {
  streamIdleMs?: number | undefined;
}

export class ToolCallTracker {
  private readonly activeToolCalls = new Map<string, Set<string>>();
  private readonly toolTitles = new Map<string, string>();
  private readonly sessionMessageIds = new Map<string, string>();
  private readonly streamingSessions = new Set<string>();
  private readonly lastChunkAt = new Map<string, number>();
  private readonly streamIdleMs: number;

  constructor(options?: DanglingToolCallsOptions) {
    this.streamIdleMs = options?.streamIdleMs ?? DEFAULT_STREAM_IDLE_MS;
  }

  setTitle(toolCallId: string, title: string): void {
    this.toolTitles.set(toolCallId, title);
  }

  getTitle(toolCallId: string): string | undefined {
    return this.toolTitles.get(toolCallId);
  }

  getOrCreateMessageId(sessionId: string): string {
    let id = this.sessionMessageIds.get(sessionId);
    if (!id) {
      id = `msg_${randomUUID()}`;
      this.sessionMessageIds.set(sessionId, id);
    }
    return id;
  }

  clearMessageId(sessionId: string): void {
    this.sessionMessageIds.delete(sessionId);
    this.streamingSessions.delete(sessionId);
    this.lastChunkAt.delete(sessionId);
  }

  isStreaming(sessionId: string): boolean {
    if (!this.streamingSessions.has(sessionId)) return false;
    const last = this.lastChunkAt.get(sessionId);
    if (last !== undefined && Date.now() - last >= this.streamIdleMs) {
      this.streamingSessions.delete(sessionId);
      this.lastChunkAt.delete(sessionId);
      return false;
    }
    return true;
  }

  setStreaming(sessionId: string, streaming: boolean): void {
    if (streaming) {
      this.streamingSessions.add(sessionId);
      this.lastChunkAt.set(sessionId, Date.now());
    } else {
      this.streamingSessions.delete(sessionId);
      this.lastChunkAt.delete(sessionId);
    }
  }

  recordToolCall(sessionId: string, toolCallId: string): void {
    let set = this.activeToolCalls.get(sessionId);
    if (!set) {
      set = new Set<string>();
      this.activeToolCalls.set(sessionId, set);
    }
    set.add(toolCallId);
  }

  resolveToolCall(sessionId: string, toolCallId: string): void {
    const set = this.activeToolCalls.get(sessionId);
    if (set) {
      set.delete(toolCallId);
      if (set.size === 0) {
        this.activeToolCalls.delete(sessionId);
      }
    }
  }

  hasActiveToolCalls(sessionId: string): boolean {
    const set = this.activeToolCalls.get(sessionId);
    return (set?.size ?? 0) > 0;
  }

  getActiveToolCalls(sessionId: string): string[] {
    const set = this.activeToolCalls.get(sessionId);
    return set ? Array.from(set) : [];
  }

  clearSession(sessionId: string): void {
    this.activeToolCalls.delete(sessionId);
    this.clearMessageId(sessionId);
  }

  flushDangling(sessionId: string, exceptToolCallId?: string): AcpStreamMessage[] {
    const set = this.activeToolCalls.get(sessionId);
    if (!set || set.size === 0) return [];

    const messages: AcpStreamMessage[] = [];
    for (const toolCallId of set) {
      if (exceptToolCallId && toolCallId === exceptToolCallId) continue;
      messages.push(createToolCompletionMessage(sessionId, toolCallId));
    }

    if (exceptToolCallId && set.has(exceptToolCallId)) {
      set.clear();
      set.add(exceptToolCallId);
    } else {
      this.activeToolCalls.delete(sessionId);
    }

    return messages;
  }

  dispose(): void {
    this.activeToolCalls.clear();
    this.toolTitles.clear();
    this.sessionMessageIds.clear();
    this.streamingSessions.clear();
    this.lastChunkAt.clear();
  }
}

function handleToolCall(
  update: SessionUpdatePayload,
  sessionId: string,
  tracker: ToolCallTracker,
): AcpStreamMessage[] {
  const toolCallId = update.toolCallId;
  const flushMessages = tracker.flushDangling(sessionId, toolCallId);

  if (!update.title && update.name) {
    update.title = deriveToolTitle(update.name, update.rawInput);
  }
  if (toolCallId && update.title) {
    tracker.setTitle(toolCallId, update.title);
  }

  if (toolCallId) {
    if (update.status === "completed" || update.status === "failed") {
      tracker.resolveToolCall(sessionId, toolCallId);
    } else if (isBackgroundedOutput(update.rawOutput) || isBackgroundedOutput(update.content)) {
      update.status = "completed";
      tracker.resolveToolCall(sessionId, toolCallId);
    } else {
      tracker.recordToolCall(sessionId, toolCallId);
    }
  }
  return flushMessages;
}

function handleToolCallUpdate(
  update: SessionUpdatePayload,
  sessionId: string,
  tracker: ToolCallTracker,
): void {
  const toolCallId = update.toolCallId;
  if (!toolCallId) return;

  if (!update.title) {
    const knownTitle = tracker.getTitle(toolCallId);
    if (knownTitle) {
      update.title = knownTitle;
    } else if (update.name) {
      update.title = deriveToolTitle(update.name, update.rawInput);
    }
  }

  if (update.status === "completed" || update.status === "failed") {
    tracker.resolveToolCall(sessionId, toolCallId);
  } else if (isBackgroundedOutput(update.rawOutput) || isBackgroundedOutput(update.content)) {
    update.status = "completed";
    tracker.resolveToolCall(sessionId, toolCallId);
  }
}

function handleMessageChunk(
  sessionId: string,
  tracker: ToolCallTracker,
  msg: AcpStreamMessage,
  update: SessionUpdatePayload,
): AcpStreamMessage[] {
  if (update.sessionUpdate === SESSION_UPDATES.AGENT_MESSAGE_CHUNK) {
    if (!update.messageId) {
      update.messageId = tracker.getOrCreateMessageId(sessionId);
    }
  }

  if (tracker.hasActiveToolCalls(sessionId) && !tracker.isStreaming(sessionId)) {
    const completions = tracker.flushDangling(sessionId);
    tracker.setStreaming(sessionId, true);
    return [...completions, msg];
  }
  tracker.setStreaming(sessionId, true);
  return [msg];
}

function processInbound(msg: AcpStreamMessage, tracker: ToolCallTracker): AcpStreamMessage[] {
  if (!isMethod(msg, ACP_METHODS.SESSION_UPDATE)) return [msg];

  const sessionId = extractSessionId(msg);
  if (!sessionId) return [msg];

  const update = (msg.params as SessionUpdateParams | undefined)?.update;
  if (!update) return [msg];

  const kind = update.sessionUpdate;
  if (kind === SESSION_UPDATES.TOOL_CALL) {
    const flushMessages = handleToolCall(update, sessionId, tracker);
    return [...flushMessages, msg];
  }
  if (kind === SESSION_UPDATES.TOOL_CALL_UPDATE) {
    handleToolCallUpdate(update, sessionId, tracker);
    return [msg];
  }
  if (kind === SESSION_UPDATES.USAGE_UPDATE) {
    tracker.setStreaming(sessionId, false);
    return [msg];
  }
  if (
    kind === SESSION_UPDATES.AGENT_MESSAGE_CHUNK ||
    kind === SESSION_UPDATES.AGENT_THOUGHT_CHUNK
  ) {
    return handleMessageChunk(sessionId, tracker, msg, update);
  }
  return [msg];
}

function processOutbound(msg: AcpStreamMessage, tracker: ToolCallTracker): AcpStreamMessage {
  if (isMethod(msg, ACP_METHODS.SESSION_PROMPT) || isMethod(msg, ACP_METHODS.SESSION_CANCEL)) {
    const sessionId = extractSessionId(msg);
    if (sessionId) tracker.clearSession(sessionId);
  }
  return msg;
}

export function createDanglingToolCallsFix(
  options?: DanglingToolCallsOptions,
): AcpFix & { tracker: ToolCallTracker } {
  const tracker = new ToolCallTracker(options);

  return {
    name: "dangling-tool-calls",
    description:
      "Auto-completes dangling and backgrounded tool calls on turn boundaries to stop infinite spinners",
    tracker,

    onOutbound(msg: AcpStreamMessage, _context: OutboundContext): AcpStreamMessage {
      return processOutbound(msg, tracker);
    },

    onInbound(msg: AcpStreamMessage, _context: InboundContext): AcpStreamMessage[] {
      return processInbound(msg, tracker);
    },

    onTurnEnd(sessionId: string, _context: InboundContext): AcpStreamMessage[] {
      tracker.clearMessageId(sessionId);
      return tracker.flushDangling(sessionId);
    },

    onRecycle(): void {
      tracker.dispose();
    },

    dispose(): void {
      tracker.dispose();
    },
  };
}

export const danglingToolCallsFix = createDanglingToolCallsFix();
export const createToolCallCleanupFix = createDanglingToolCallsFix;
export const toolCallCleanupFix = danglingToolCallsFix;
