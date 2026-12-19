/**
 * Problem:
 * Standard ACP clients configure custom system prompts, workspace instructions, and personas
 * via `_meta.systemPrompt` (or nested `_meta.<client>.systemPrompt`). Upstream ignores
 * `_meta.systemPrompt` directly (ACP >= 1.5.29 supports `_meta.antigravity.systemPrompt.append`,
 * while legacy `agy_acp_server` <= 1.5.2 had no native system prompt support at all).
 *
 * Solution:
 * Detects native `agentCapabilities._meta.antigravity.systemPrompt.append` support on `initialize`
 * and maps client `_meta.systemPrompt` plus sibling fix instructions directly into
 * `_meta.antigravity.systemPrompt.append` on `session/new` without polluting user prompt turns.
 * Falls back to injecting `<system_instruction>` / `<user_instruction>` into the first prompt turn
 * on legacy servers that do not advertise native append support.
 */

import {
  ACP_METHODS,
  isMethod,
  type AcpStreamMessage,
  type AcpFix,
  type CachedSessionMetadata,
  type InboundContext,
  type OutboundContext,
  type SessionCache,
  type SessionPromptParams,
} from "../../core/types.js";
import {
  extractSessionId,
  getOrCreateSession,
  recordPendingSessionMetadata,
} from "../../core/session-cache.js";

export const INSTRUCTION_BLOCKS_PREFIX_PATTERN =
  /^\s*(?:<\s*(?:system|user)[-_](?:instruction|message)(?:\s+[^>]*)?>[\s\S]*?<\/\s*(?:system|user)[-_](?:instruction|message)\s*>\s*|<\s*skills(?:\s+[^>]*)?>[\s\S]*?<\/\s*skills\s*>\s*)+/i;

const nativeAppendSupport = new WeakMap<SessionCache, boolean>();

export function stripSystemContext(text: string): string {
  return text.replace(INSTRUCTION_BLOCKS_PREFIX_PATTERN, "");
}

export function formatSystemContext(
  systemPrompt?: string,
  harnessInstructions: readonly string[] = [],
): string {
  const blocks: string[] = [];

  if (harnessInstructions.length > 0) {
    const formatted = harnessInstructions.map((r) => `- ${r}`).join("\n");
    blocks.push(`<system_instruction>\n${formatted}\n</system_instruction>`);
  }

  if (systemPrompt && systemPrompt.trim().length > 0) {
    blocks.push(`<user_instruction>\n${systemPrompt.trim()}\n</user_instruction>`);
  }

  return blocks.join("\n\n");
}

function formatNativeSystemAppend(
  systemPrompt?: string,
  harnessInstructions: readonly string[] = [],
): string {
  const sections: string[] = [];
  if (harnessInstructions.length > 0) {
    sections.push(harnessInstructions.map((r) => `- ${r}`).join("\n"));
  }
  if (systemPrompt && systemPrompt.trim().length > 0) {
    sections.push(systemPrompt.trim());
  }
  return sections.join("\n\n");
}

interface PromptChunk {
  type?: string;
  text?: string;
  [key: string]: unknown;
}

interface OutboundParams {
  sessionId?: string;
  prompt?: PromptChunk[];
  _meta?: Record<string, unknown>;
  cwd?: string;
}

function findNestedSystemPrompt(meta: Record<string, unknown>): string | undefined {
  for (const [key, val] of Object.entries(meta)) {
    if (key === "antigravity") continue;
    if (val && typeof val === "object" && "systemPrompt" in val) {
      const nested = (val as { systemPrompt?: unknown }).systemPrompt;
      if (typeof nested === "string" && nested.trim().length > 0) {
        return nested.trim();
      }
    }
  }
  return undefined;
}

export function extractSystemPrompt(msg: AcpStreamMessage): string | undefined {
  if (!("params" in msg) || !msg.params) return undefined;
  const params = msg.params as OutboundParams;
  if (!params._meta) return undefined;

  if (typeof params._meta.systemPrompt === "string") {
    const trimmed = params._meta.systemPrompt.trim();
    if (trimmed.length > 0) return trimmed;
  }

  return findNestedSystemPrompt(params._meta);
}

export function injectSystemContext(
  prompt: unknown,
  systemPrompt?: string,
  harnessInstructions: readonly string[] = [],
): void {
  if (!Array.isArray(prompt)) return;
  const context = formatSystemContext(systemPrompt, harnessInstructions);
  if (!context) return;

  const firstChunk = prompt[0] as PromptChunk | undefined;
  if (firstChunk && firstChunk.type === "text" && typeof firstChunk.text === "string") {
    firstChunk.text = `${context}\n\n${firstChunk.text}`;
  } else {
    prompt.unshift({
      type: "text",
      text: context,
    });
  }
}

function hasNativeAppendCapability(msg: AcpStreamMessage): boolean {
  if (!("result" in msg) || !msg.result || typeof msg.result !== "object") return false;
  const caps = (msg.result as { agentCapabilities?: Record<string, unknown> }).agentCapabilities;
  const meta = caps?._meta as Record<string, unknown> | undefined;
  const agy = meta?.antigravity as Record<string, unknown> | undefined;
  const sp = agy?.systemPrompt as Record<string, unknown> | undefined;
  return sp?.append === true;
}

function appendToNativeMeta(params: OutboundParams, addition: string): void {
  if (!params._meta) params._meta = {};
  const meta = params._meta;
  const agy =
    meta.antigravity && typeof meta.antigravity === "object"
      ? (meta.antigravity as Record<string, unknown>)
      : {};
  const sp =
    agy.systemPrompt && typeof agy.systemPrompt === "object"
      ? (agy.systemPrompt as Record<string, unknown>)
      : {};
  const existing = typeof sp.append === "string" ? sp.append.trim() : "";
  sp.append = existing ? `${existing}\n\n${addition}` : addition;
  agy.systemPrompt = sp;
  meta.antigravity = agy;
}

function collectSystemInstructions(
  fixes: readonly AcpFix[] | undefined,
  session: CachedSessionMetadata,
  context: OutboundContext,
): string[] {
  if (!fixes) return [];
  const instructions: string[] = [];
  for (const fix of fixes) {
    const list = fix.getSystemInstructions?.(session, context);
    if (list && list.length > 0) {
      instructions.push(...list);
    }
  }
  return instructions;
}

function applyNativeSystemPrompt(
  msg: AcpStreamMessage,
  systemPrompt: string | undefined,
  context: OutboundContext,
): void {
  if (!("params" in msg) || !msg.params || typeof msg.params !== "object") return;
  const params = msg.params as OutboundParams;
  const placeholderSession: CachedSessionMetadata = {
    sessionId: "",
    lastConfigOptions: new Map(),
    fixData: new Map(),
  };
  const instructions = collectSystemInstructions(context.fixes, placeholderSession, context);
  const combined = formatNativeSystemAppend(systemPrompt, instructions);
  if (combined) {
    appendToNativeMeta(params, combined);
  }
  if ("id" in msg && msg.id !== null && msg.id !== undefined) {
    const pending = context.sessionCache.pendingSessionMetadata.get(msg.id) ?? {};
    pending.fixData ??= new Map();
    pending.fixData.set("hasInjectedSystemContext", true);
    recordPendingSessionMetadata(context.sessionCache, msg.id, pending);
  }
}

function handleSessionNewOutbound(msg: AcpStreamMessage, context: OutboundContext): void {
  const systemPrompt = extractSystemPrompt(msg);
  if (context.sessionCache && nativeAppendSupport.get(context.sessionCache)) {
    applyNativeSystemPrompt(msg, systemPrompt, context);
    return;
  }

  if (!systemPrompt || !("id" in msg) || msg.id === null || msg.id === undefined) return;
  const pending = context.sessionCache.pendingSessionMetadata.get(msg.id) ?? {};
  pending.fixData ??= new Map();
  pending.fixData.set("systemPrompt", systemPrompt);
  recordPendingSessionMetadata(context.sessionCache, msg.id, pending);
}

function handleSessionPromptOutbound(msg: AcpStreamMessage, context: OutboundContext): void {
  const sessionId = extractSessionId(msg);
  if (!sessionId) return;

  const session = getOrCreateSession(context.sessionCache, sessionId);
  if (session.fixData?.get("hasInjectedSystemContext")) return;

  const systemPrompt = session.fixData?.get("systemPrompt") as string | undefined;
  const prompt =
    "params" in msg ? (msg.params as SessionPromptParams | undefined)?.prompt : undefined;
  const instructions = collectSystemInstructions(context.fixes, session, context);

  injectSystemContext(prompt, systemPrompt, instructions);
  session.fixData ??= new Map();
  session.fixData.set("hasInjectedSystemContext", true);
}

export const missingSystemPromptFix: AcpFix = {
  name: "missing-system-prompt",
  description:
    "Maps client system prompts to native _meta.antigravity.systemPrompt.append (or falls back to prompt injection)",

  onInbound(msg: AcpStreamMessage, context: InboundContext): AcpStreamMessage[] {
    if (context.sessionCache && hasNativeAppendCapability(msg)) {
      nativeAppendSupport.set(context.sessionCache, true);
    }
    return [msg];
  },

  onOutbound(msg: AcpStreamMessage, context: OutboundContext): AcpStreamMessage {
    if (isMethod(msg, ACP_METHODS.SESSION_NEW)) {
      handleSessionNewOutbound(msg, context);
    } else if (isMethod(msg, ACP_METHODS.SESSION_PROMPT)) {
      handleSessionPromptOutbound(msg, context);
    }
    return msg;
  },
};

export const systemPromptFix = missingSystemPromptFix;
