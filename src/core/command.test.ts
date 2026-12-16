import { describe, expect, it } from "vitest";
import {
  DEFAULT_AGY_VERSION,
  agyCommand,
  getAgyVersion,
  getBinaryUrl,
  getPlatformKey,
  isLegacyAgyVersion,
  isLegacyBinary,
} from "./command.js";

describe("agyCommand", () => {
  it("fails with descriptive error when running on unsupported platforms", () => {
    expect(() => agyCommand("freebsd" as NodeJS.Platform)).toThrow(/does not support freebsd/);
  });

  it("uses custom legacy binary path when configured via environment override", () => {
    const custom = "/custom/path/to/agy_acp_server.par";
    expect(agyCommand("darwin", custom)).toEqual([custom]);
  });

  it("appends required --uid flag on linux for legacy agy_acp_server binaries", () => {
    const custom = "/custom/path/to/agy_acp_server.par";
    expect(agyCommand("linux", custom)).toEqual([custom, "--uid="]);
  });

  it("appends acp --process-per-session flags for modern antigravity CLI binaries", () => {
    const custom = "/custom/path/to/antigravity";
    expect(agyCommand("darwin", custom)).toEqual([custom, "acp", "--process-per-session"]);
    expect(agyCommand("linux", custom)).toEqual([custom, "acp", "--process-per-session"]);
    expect(agyCommand("win32", String.raw`C:\antigravity\cli_windows_x64.exe`)).toEqual([
      String.raw`C:\antigravity\cli_windows_x64.exe`,
      "acp",
      "--process-per-session",
    ]);
  });
});

describe("version and binary URLs", () => {
  it("defaults to baseline upstream version when no override is provided", () => {
    const origOfficial = process.env.REFINED_AGY_OFFICIAL_ACP_VERSION;
    const orig = process.env.REFINED_AGY_VERSION;
    try {
      delete process.env.REFINED_AGY_OFFICIAL_ACP_VERSION;
      delete process.env.REFINED_AGY_VERSION;
      expect(getAgyVersion()).toBe(DEFAULT_AGY_VERSION);
    } finally {
      if (origOfficial !== undefined) process.env.REFINED_AGY_OFFICIAL_ACP_VERSION = origOfficial;
      if (orig !== undefined) process.env.REFINED_AGY_VERSION = orig;
    }
  });

  it("classifies legacy vs modern versions and binary names", () => {
    expect(isLegacyAgyVersion("1.1.1")).toBe(true);
    expect(isLegacyAgyVersion("1.5.2")).toBe(true);
    expect(isLegacyAgyVersion("1.5.29")).toBe(false);
    expect(isLegacyAgyVersion("2.0.0")).toBe(false);
    expect(isLegacyBinary("/tmp/agy_acp_server.par")).toBe(true);
    expect(isLegacyBinary("/tmp/agy_acp_server.exe")).toBe(true);
    expect(isLegacyBinary("/tmp/antigravity")).toBe(false);
  });

  it("resolves modern CLI binary URLs for 1.5.29+ and legacy URLs for <=1.5.2", () => {
    const origOfficial = process.env.REFINED_AGY_OFFICIAL_ACP_VERSION;
    try {
      process.env.REFINED_AGY_OFFICIAL_ACP_VERSION = "1.5.29";
      expect(getAgyVersion()).toBe("1.5.29");
      expect(getBinaryUrl("darwin-arm64")).toContain("cli_mac_arm64.tar.gz");
      expect(getBinaryUrl("darwin-x64")).toContain("cli_mac_x64.tar.gz");
      expect(getBinaryUrl("win32-x64")).toContain("cli_windows_x64.exe");

      expect(getBinaryUrl("darwin-arm64", "1.5.2")).toContain(
        "agy-acp-server-1.5.2-darwin-arm64.zip",
      );
      expect(getBinaryUrl("darwin-arm64", "1.1.1")).toContain(
        "agy-acp-server-agy_acp_server_1.1.1-darwin-arm64.zip",
      );
      expect(getBinaryUrl("darwin-x64", "1.1.1")).toContain(
        "agy-acp-server-agy_acp_server_1.1.1-darwin-x86_64.zip",
      );
    } finally {
      if (origOfficial !== undefined) process.env.REFINED_AGY_OFFICIAL_ACP_VERSION = origOfficial;
      else delete process.env.REFINED_AGY_OFFICIAL_ACP_VERSION;
    }
  });

  it("returns null binary URL for unsupported architecture targets", () => {
    expect(getBinaryUrl("freebsd-x64")).toBeNull();
  });

  it("maps operating system and architecture to valid platform keys", () => {
    expect(getPlatformKey("darwin", "arm64")).toBe("darwin-arm64");
    expect(getPlatformKey("darwin", "x64")).toBe("darwin-x64");
    expect(getPlatformKey("freebsd", "x64")).toBeNull();
  });
});
