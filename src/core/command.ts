import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export const DEFAULT_AGY_VERSION = "1.5.29";
export const ACP_REGISTRY_URL =
  "https://raw.githubusercontent.com/agentclientprotocol/registry/main/antigravity-acp/agent.json";

const DEFAULT_CLI_BUILD_ID = "4984632496750592";

const REGISTRY_PLATFORM_KEYS: Readonly<Record<string, string>> = {
  "darwin-arm64": "darwin-aarch64",
  "darwin-x64": "darwin-x86_64",
  "linux-x64": "linux-x86_64",
  "linux-arm64": "linux-aarch64",
  "win32-x64": "windows-x86_64",
  "win32-arm64": "windows-aarch64",
};

export function getAgyVersion(): string {
  return (
    process.env.REFINED_AGY_OFFICIAL_ACP_VERSION?.trim() ||
    process.env.REFINED_AGY_VERSION?.trim() ||
    DEFAULT_AGY_VERSION
  );
}

export function isLegacyAgyVersion(version: string): boolean {
  const match = version.trim().match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return false;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (major !== 1) return major < 1;
  if (minor !== 5) return minor < 5;
  return patch <= 2;
}

export function isLegacyBinary(executablePath: string): boolean {
  const base = path.basename(executablePath).toLowerCase();
  return base === "agy_acp_server.par" || base === "agy_acp_server.exe";
}

function getLegacyArchivePrefix(version: string): string {
  return version.startsWith("1.1.") ? "agy-acp-server-agy_acp_server_" : "agy-acp-server-";
}

function getLegacyBinaryUrls(version: string): Record<string, string> {
  const prefix = getLegacyArchivePrefix(version);
  return {
    "darwin-arm64": `https://dl.google.com/agy-extensions/releases/macos/${prefix}${version}-darwin-arm64.zip`,
    "darwin-x64": `https://dl.google.com/agy-extensions/releases/macos/${prefix}${version}-darwin-x86_64.zip`,
    "linux-x64": `https://dl.google.com/agy-extensions/releases/linux/${prefix}${version}-linux-x86_64.zip`,
    "linux-arm64": `https://dl.google.com/agy-extensions/releases/linux/${prefix}${version}-linux-arm64.zip`,
    "win32-x64": `https://dl.google.com/agy-extensions/releases/windows/${prefix}${version}-windows-x86_64.zip`,
    "win32-arm64": `https://dl.google.com/agy-extensions/releases/windows/${prefix}${version}-windows-arm64.zip`,
  };
}

function getCliBinaryUrls(version: string, buildId = DEFAULT_CLI_BUILD_ID): Record<string, string> {
  const base = `https://storage.googleapis.com/antigravity-public/antigravity-cli/${version}-${buildId}`;
  return {
    "darwin-arm64": `${base}/darwin-arm/cli_mac_arm64.tar.gz`,
    "darwin-x64": `${base}/darwin-x64/cli_mac_x64.tar.gz`,
    "linux-x64": `${base}/linux-x64/cli_linux_x64.tar.gz`,
    "linux-arm64": `${base}/linux-arm/cli_linux_arm64.tar.gz`,
    "win32-x64": `${base}/windows-x64/cli_windows_x64.exe`,
    "win32-arm64": `${base}/windows-arm/cli_windows_arm64.exe`,
  };
}

export function getBinaryUrls(version: string = getAgyVersion()): Record<string, string> {
  if (isLegacyAgyVersion(version)) {
    return getLegacyBinaryUrls(version);
  }
  return getCliBinaryUrls(version);
}

export function getBinaryUrl(
  platformKey: string | null | undefined,
  version: string = getAgyVersion(),
): string | null {
  if (!platformKey) return null;
  return getBinaryUrls(version)[platformKey] ?? null;
}

export function getPlatformKey(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): string | null {
  const key = `${platform}-${arch}`;
  return key in getBinaryUrls() ? key : null;
}

export function extractZip(zipPath: string, targetDir: string): void {
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o755 });
  try {
    execFileSync("tar", ["-xf", zipPath, "-C", targetDir], { stdio: "ignore" });
  } catch {
    execFileSync("unzip", ["-q", "-o", zipPath, "-d", targetDir], { stdio: "ignore" });
  }
}

export function extractTarGz(tarPath: string, targetDir: string): void {
  fs.mkdirSync(targetDir, { recursive: true, mode: 0o755 });
  execFileSync("tar", ["-xzf", tarPath, "-C", targetDir], { stdio: "ignore" });
}

interface RegistryBinaryEntry {
  archive?: string;
  cmd?: string;
}

interface RegistryManifest {
  version?: string;
  distribution?: {
    binary?: Record<string, RegistryBinaryEntry>;
  };
}

function resolveRegistryEntry(
  manifest: RegistryManifest,
  registryKey: string,
  platformKey: string,
  requestedVersion: string,
  hasVersionOverride: boolean,
): { url: string; binaryName: string } | null {
  if (hasVersionOverride && manifest.version && manifest.version !== requestedVersion) {
    return null;
  }
  const entry = manifest.distribution?.binary?.[registryKey];
  if (!entry?.archive) return null;
  const binaryName = entry.cmd ? path.basename(entry.cmd) : getDefaultBinaryName(platformKey);
  return { url: entry.archive, binaryName };
}

async function fetchRegistryBinary(
  platformKey: string,
  requestedVersion: string,
  hasVersionOverride: boolean,
): Promise<{ url: string; binaryName: string } | null> {
  const registryKey = REGISTRY_PLATFORM_KEYS[platformKey];
  if (!registryKey) return null;
  try {
    const res = await fetch(ACP_REGISTRY_URL, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const manifest = (await res.json()) as RegistryManifest;
    return resolveRegistryEntry(
      manifest,
      registryKey,
      platformKey,
      requestedVersion,
      hasVersionOverride,
    );
  } catch {
    return null;
  }
}

function getDefaultBinaryName(platformKey: string, legacy = false): string {
  if (legacy) {
    return platformKey.startsWith("win32-") ? "agy_acp_server.exe" : "agy_acp_server.par";
  }
  if (platformKey === "win32-arm64") return "cli_windows_arm64.exe";
  if (platformKey === "win32-x64") return "cli_windows_x64.exe";
  return "antigravity";
}

async function downloadFile(url: string, destPath: string): Promise<void> {
  const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!res.ok || !res.body) {
    throw new Error(`Failed to download Antigravity ACP binary: HTTP ${res.status}`);
  }
  fs.writeFileSync(destPath, Buffer.from(await res.arrayBuffer()));
}

async function resolveDownloadTarget(
  platformKey: string,
): Promise<{ url: string; binaryName: string }> {
  const version = getAgyVersion();
  const legacy = isLegacyAgyVersion(version);
  const hasOverride = Boolean(
    process.env.REFINED_AGY_OFFICIAL_ACP_VERSION?.trim() || process.env.REFINED_AGY_VERSION?.trim(),
  );

  if (!legacy) {
    const fromRegistry = await fetchRegistryBinary(platformKey, version, hasOverride);
    if (fromRegistry) return fromRegistry;
  }

  const url = getBinaryUrl(platformKey, version);
  if (!url) {
    throw new Error(
      `Unsupported platform for Antigravity ACP: ${process.platform} (${process.arch})`,
    );
  }
  return { url, binaryName: getDefaultBinaryName(platformKey, legacy) };
}

async function installArchiveOrBinary(
  url: string,
  installDir: string,
  binaryPath: string,
): Promise<void> {
  if (url.endsWith(".tar.gz")) {
    const tempTar = path.join(os.tmpdir(), `agy-acp-${Date.now()}.tar.gz`);
    await downloadFile(url, tempTar);
    try {
      extractTarGz(tempTar, installDir);
    } finally {
      fs.rmSync(tempTar, { force: true });
    }
    return;
  }
  if (url.endsWith(".zip")) {
    const tempZip = path.join(os.tmpdir(), `agy-acp-${Date.now()}.zip`);
    await downloadFile(url, tempZip);
    try {
      extractZip(tempZip, installDir);
    } finally {
      fs.rmSync(tempZip, { force: true });
    }
    return;
  }
  await downloadFile(url, binaryPath);
}

export async function ensureAntigravityBinary(): Promise<string> {
  const platformKey = getPlatformKey();
  if (!platformKey) {
    throw new Error(
      `Unsupported platform for Antigravity ACP: ${process.platform} (${process.arch})`,
    );
  }

  const { url, binaryName } = await resolveDownloadTarget(platformKey);
  const installDir = path.join(os.homedir(), ".local", "share", "antigravity-acp");
  fs.mkdirSync(installDir, { recursive: true, mode: 0o755 });
  const binaryPath = path.join(installDir, binaryName);

  await installArchiveOrBinary(url, installDir, binaryPath);

  if (process.platform !== "win32" && fs.existsSync(binaryPath)) {
    fs.chmodSync(binaryPath, 0o755);
  }
  return binaryPath;
}

function resolveExecutable(platform: NodeJS.Platform, override?: string): string {
  const trimmed = override?.trim();
  if (trimmed) return trimmed;

  const modernNames =
    platform === "win32"
      ? [
          process.arch === "arm64" ? "cli_windows_arm64.exe" : "cli_windows_x64.exe",
          "antigravity.exe",
        ]
      : ["antigravity"];
  const legacyNames = platform === "win32" ? ["agy_acp_server.exe"] : ["agy_acp_server.par"];

  const searchDirs = [
    path.join(os.homedir(), ".local", "share", "antigravity-acp"),
    path.join("/opt", "homebrew", "bin"),
    path.join("/usr", "local", "bin"),
  ];

  for (const name of [...modernNames, ...legacyNames]) {
    for (const dir of searchDirs) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }

  return modernNames[0]!;
}

export function agyCommand(
  platform: NodeJS.Platform = process.platform,
  override = process.env.REFINED_AGY_ACP_BIN,
): readonly [string, ...string[]] {
  if (platform !== "darwin" && platform !== "linux" && platform !== "win32") {
    throw new Error(`Antigravity ACP server does not support ${platform}`);
  }
  const executable = resolveExecutable(platform, override);
  if (isLegacyBinary(executable)) {
    return platform === "linux" ? [executable, "--uid="] : [executable];
  }
  return [executable, "acp", "--process-per-session"];
}
