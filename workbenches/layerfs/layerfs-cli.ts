import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const DEFAULT_CALLER = "user_penguin_workbench";

export interface LayerfsVersion {
  version: string;
  commit: string;
  dirty: boolean;
  features: string[];
}

export interface LayerfsCliError {
  code: number;
  error: string;
  message: string;
  fix?: string;
}

export interface CliResult<T> {
  ok: true;
  data: T;
}

export interface CliFailure {
  ok: false;
  error: LayerfsCliError;
}

export type CliResponse<T> = CliResult<T> | CliFailure;

export async function resolveLayerfsBinary(configuredPath?: string | null): Promise<string> {
  const pathDirs = (process.env.PATH ?? "")
    .split(path.delimiter)
    .filter(Boolean)
    .map((dir) => path.join(dir, "layerfs"));

  const candidates = [
    configuredPath?.trim() || "",
    process.env.LAYERFS_CLI?.trim() || "",
    ...pathDirs,
    path.join(os.homedir(), ".local", "bin", "layerfs"),
    "/opt/homebrew/bin/layerfs",
    "/usr/local/bin/layerfs",
    path.join(os.homedir(), "Developer", "layerfs", "target", "release", "layerfs"),
    path.join(os.homedir(), "Developer", "layerfs", "target", "debug", "layerfs"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Try next candidate.
    }
  }
  return "layerfs";
}

export function resolveCallsLogPath(): string {
  const root = process.env.LAYERFS_ROOT?.trim() || path.join(os.homedir(), ".layerfs");
  return path.join(root, "home", "trace", "calls.jsonl");
}

function parseJsonSafe(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    const lines = trimmed.split("\n").filter((l) => l.trim().length > 0);
    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        return JSON.parse(lines[i]!);
      } catch {
        // Keep searching upward.
      }
    }
    return null;
  }
}

export async function runLayerfsJson<T>(
  binary: string,
  args: string[],
  options?: { caller?: string | null; timeoutMs?: number },
): Promise<CliResponse<T>> {
  const finalArgs = [...args];
  if (options?.caller !== null) {
    finalArgs.push("--caller", options?.caller ?? DEFAULT_CALLER);
  }
  if (!finalArgs.includes("--json")) {
    finalArgs.push("--json");
  }

  try {
    const { stdout } = await execFileAsync(binary, finalArgs, {
      timeout: options?.timeoutMs ?? 20_000,
      maxBuffer: 16 * 1024 * 1024,
      env: process.env,
    });
    const parsed = parseJsonSafe(stdout);
    if (parsed === null) {
      return {
        ok: false,
        error: {
          code: 125,
          error: "InvalidJson",
          message: `LayerFS returned non-JSON output for: ${args.join(" ")}`,
        },
      };
    }
    return { ok: true, data: parsed as T };
  } catch (err) {
    const e = err as NodeJS.ErrnoException & {
      code?: number | string;
      stdout?: string;
      stderr?: string;
    };
    if (e.code === "ENOENT") {
      return {
        ok: false,
        error: {
          code: 127,
          error: "BinaryNotFound",
          message: `Cannot execute layerfs binary "${binary}". Configure its path in Settings.`,
          fix: "Set the full path to your layerfs binary under Settings.",
        },
      };
    }
    const stdoutParsed = typeof e.stdout === "string" ? parseJsonSafe(e.stdout) : null;
    if (stdoutParsed && typeof stdoutParsed === "object" && !("error" in stdoutParsed)) {
      return { ok: true, data: stdoutParsed as T };
    }
    const stderrParsed = typeof e.stderr === "string" ? parseJsonSafe(e.stderr) : null;
    if (stderrParsed && typeof stderrParsed === "object") {
      const rec = stderrParsed as Record<string, unknown>;
      return {
        ok: false,
        error: {
          code: typeof e.code === "number" ? e.code : 125,
          error: typeof rec.error === "string" ? rec.error : "Refused",
          message:
            typeof rec.message === "string"
              ? rec.message
              : typeof e.stderr === "string" && e.stderr.trim()
                ? e.stderr.trim()
                : e.message,
          ...(typeof rec.fix === "string" ? { fix: rec.fix } : {}),
        },
      };
    }
    return {
      ok: false,
      error: {
        code: typeof e.code === "number" ? e.code : 125,
        error: "CommandFailed",
        message:
          (typeof e.stderr === "string" && e.stderr.trim()) ||
          e.message ||
          "layerfs exited with error",
      },
    };
  }
}

export function isSafeName(value: string): boolean {
  return /^[A-Za-z0-9._/@:-]+$/.test(value) && !value.startsWith("-") && !value.includes("..");
}

export function isSafeTreePath(value: string): boolean {
  return value.startsWith("/") && !value.includes("\0") && !value.includes("..");
}

export async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++;
      out[idx] = await fn(items[idx]!);
    }
  });
  await Promise.all(workers);
  return out;
}
