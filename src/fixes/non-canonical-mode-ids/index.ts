/**
 * Problem:
 * Standard ACP clients (like Paseo) send mode identifiers such as `dangerously-skip-permissions`
 * (and, on legacy `agy_acp_server` <= 1.5.2, `accept-edits` and `plan`). Upstream rejects
 * unsupported mode aliases with `-32602 Unknown mode`.
 *
 * Solution:
 * Tracks each session's advertised `modes.availableModes`, passing supported modes through
 * unchanged (including `accept-edits` and `plan` on ACP >= 1.5.29) while mapping unsupported
 * aliases (such as `dangerously-skip-permissions` -> `auto` or `yolo`) to the engine's supported ID.
 */

import type {
  AcpFix,
  AcpStreamMessage,
  InboundContext,
  OutboundContext,
} from "../../core/types.js";
import {
  extractSessionId,
  getFixData,
  getOrCreateSession,
  getSession,
  setFixData,
} from "../../core/session-cache.js";

export const MODE_MAPPINGS: Readonly<Record<string, string>> = {
  "accept-edits": "auto_edit",
  "dangerously-skip-permissions": "yolo",
  plan: "default",
};

const MODE_ALIAS_CANDIDATES: Readonly<Record<string, readonly string[]>> = {
  "dangerously-skip-permissions": ["yolo", "auto"],
  yolo: ["auto"],
  auto: ["yolo"],
  "accept-edits": ["auto_edit"],
  auto_edit: ["accept-edits"],
  plan: ["default"],
};

const AVAILABLE_MODES_KEY = "availableModes";

/**
 * Normalizes client mode IDs to an Antigravity supported mode ID.
 * When `availableModes` is provided (from `session/new` or `session/load`),
 * modes already supported by upstream pass through unchanged, and unsupported
 * aliases map to the first supported equivalent.
 */
export function normalizeModeId(
  modeId?: string,
  availableModes?: ReadonlySet<string>,
): string | undefined {
  if (!modeId) return modeId;
  if (availableModes && availableModes.size > 0) {
    if (availableModes.has(modeId)) return modeId;
    const candidates = MODE_ALIAS_CANDIDATES[modeId];
    if (candidates) {
      for (const candidate of candidates) {
        if (availableModes.has(candidate)) return candidate;
      }
    }
    return modeId;
  }
  return MODE_MAPPINGS[modeId] ?? modeId;
}

/**
 * In-place mutation of modeId in message params if present.
 */
export function normalizeModeIdOnMsg(
  msg: AcpStreamMessage,
  availableModes?: ReadonlySet<string>,
): void {
  if ("params" in msg && msg.params && typeof msg.params === "object" && "modeId" in msg.params) {
    const p = msg.params as { modeId?: string | undefined };
    if (typeof p.modeId === "string") {
      p.modeId = normalizeModeId(p.modeId, availableModes);
    }
  }
}

function extractAvailableModeIds(list: unknown): Set<string> {
  const ids = new Set<string>();
  if (!Array.isArray(list)) return ids;
  for (const item of list) {
    if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
      const id = (item as { id: string }).id;
      if (id.length > 0) ids.add(id);
    }
  }
  return ids;
}

function recordAvailableModes(msg: AcpStreamMessage, context: InboundContext): void {
  if (!("result" in msg) || !msg.result || typeof msg.result !== "object") return;
  const res = msg.result as { sessionId?: unknown; modes?: { availableModes?: unknown } };
  const ids = extractAvailableModeIds(res.modes?.availableModes);
  if (ids.size === 0 || !context.sessionCache) return;

  const sessionId = typeof res.sessionId === "string" ? res.sessionId : context.session?.sessionId;
  if (!sessionId) return;
  const session = getOrCreateSession(context.sessionCache, sessionId);
  setFixData(session, AVAILABLE_MODES_KEY, ids);
}

export const nonCanonicalModeIdsFix: AcpFix = {
  name: "non-canonical-mode-ids",
  description:
    "Translates unsupported client mode aliases (e.g. dangerously-skip-permissions) to supported engine mode IDs",

  onInbound(msg: AcpStreamMessage, context: InboundContext): AcpStreamMessage[] {
    recordAvailableModes(msg, context);
    return [msg];
  },

  onOutbound(msg: AcpStreamMessage, context: OutboundContext): AcpStreamMessage {
    const sessionId = extractSessionId(msg);
    const session =
      sessionId && context?.sessionCache ? getSession(context.sessionCache, sessionId) : undefined;
    const availableModes = session
      ? getFixData<ReadonlySet<string>>(session, AVAILABLE_MODES_KEY)
      : undefined;
    normalizeModeIdOnMsg(msg, availableModes);
    return msg;
  },
};

export const modeNormalizationFix = nonCanonicalModeIdsFix;
