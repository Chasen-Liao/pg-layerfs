import { watch } from "node:fs";
import { open, stat } from "node:fs/promises";
import path from "node:path";
import type { WorkbenchPackage, WorkbenchResponse } from "@prismshadow/penguin-server/plugin";
import {
  DEFAULT_CALLER,
  isSafeName,
  isSafeTreePath,
  mapBounded,
  resolveCallsLogPath,
  resolveLayerfsBinary,
  runLayerfsJson,
  type LayerfsVersion,
} from "./layerfs-cli.js";

interface SessionBinding {
  sessionId: string;
  project: string;
  branch: string;
  createdAt: string;
}

interface PersistedState {
  runtimePath: string | null;
  sessions: SessionBinding[];
}

interface RawBranchItem {
  branch: string;
  commit: string | null;
  forked_from?: string | null;
  base?: string | null;
}

interface RawCommitItem {
  commit: string;
  branch?: string;
  message?: string | null;
  caller?: string | null;
  parent?: string | null;
  second_parent?: string | null;
  merged_from?: string | null;
  base?: string | null;
  source_commit?: string | null;
  source_branch?: string | null;
  via?: string | null;
  created_at?: string | null;
  size?: number | null;
  new_canonical_bytes?: number | null;
  new_stored_bytes?: number | null;
  new_metadata_bytes?: number | null;
}

interface RawMachine {
  machine: string;
  platform: string;
  state?: string;
  reason?: string;
  fix?: string;
  observed_at?: string;
}

interface RawMachineStats {
  cpus?: number;
  memory_used_bytes?: number;
  memory_total_bytes?: number;
  disk_free_bytes?: number;
  disk_total_bytes?: number;
  space?: {
    layerfs_bytes?: number;
    stores?: Array<{ store: string; allocated_bytes: number }>;
    sandboxes?: Array<{ sandbox: string; allocated_bytes: number; overlays_bytes?: number }>;
  };
}

interface RawStore {
  store: string;
  engine: string;
  machine: string;
  projects: string[];
}

interface RawStoreDetail {
  engine?: string;
  state?: string;
  machine?: string;
  stats?: {
    size?: number;
    logical_bytes?: number;
    canonical_bytes?: number;
    stored_bytes?: number;
    metadata_bytes?: number;
    file_bytes?: number;
    reusable_bytes?: number;
    dedupe?: string | number | null;
    compression?: string | number | null;
  };
}

interface RawWorkspace {
  workspace?: string;
  project?: string;
  branch?: string;
  sandbox?: string;
  caller?: string;
}

function normalizeState(raw: unknown): PersistedState {
  if (!raw || typeof raw !== "object") return { runtimePath: null, sessions: [] };
  const obj = raw as Record<string, unknown>;
  const runtimePath =
    typeof obj.runtimePath === "string" && obj.runtimePath.trim() ? obj.runtimePath.trim() : null;
  const sessions = Array.isArray(obj.sessions)
    ? (obj.sessions as SessionBinding[]).filter(
        (s) =>
          s &&
          typeof s.sessionId === "string" &&
          typeof s.project === "string" &&
          typeof s.branch === "string",
      )
    : [];
  return { runtimePath, sessions };
}

function queryParam(
  query: Record<string, string | string[] | undefined> | undefined,
  key: string,
): string {
  const val = query?.[key];
  if (typeof val === "string") return val.trim();
  if (Array.isArray(val) && typeof val[0] === "string") return val[0].trim();
  return "";
}

function parseTimestamp(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function normalizeCommit(raw: RawCommitItem, fallbackBranch: string) {
  return {
    id: raw.commit,
    branch: raw.branch || fallbackBranch,
    message: raw.message ?? null,
    caller: raw.caller ?? null,
    parent: raw.parent ?? null,
    merged: raw.second_parent ?? raw.merged_from ?? null,
    base: raw.base ?? null,
    sourceCommit: raw.source_commit ?? null,
    sourceBranch: raw.source_branch ?? null,
    kind: raw.via ?? null,
    at: parseTimestamp(raw.created_at),
    size: typeof raw.size === "number" ? raw.size : null,
    newCanonicalBytes: typeof raw.new_canonical_bytes === "number" ? raw.new_canonical_bytes : null,
    newStoredBytes: typeof raw.new_stored_bytes === "number" ? raw.new_stored_bytes : null,
    newMetadataBytes: typeof raw.new_metadata_bytes === "number" ? raw.new_metadata_bytes : null,
  };
}

type NormalizedCommit = ReturnType<typeof normalizeCommit>;

const NO_STORE_HEADERS = { "cache-control": "no-store" } as const;

async function readAllBranches(binary: string, project: string): Promise<RawBranchItem[] | null> {
  const allBranches: RawBranchItem[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    const args = ["branch", "list", project, "--detail"];
    if (cursor) args.push("--cursor", cursor);
    const res = await runLayerfsJson<{
      items: RawBranchItem[];
      next_cursor?: string | null;
    }>(binary, args);
    if (!res.ok) return page === 0 ? null : allBranches;
    allBranches.push(...res.data.items);
    cursor = res.data.next_cursor ?? null;
    if (!cursor) break;
  }
  return allBranches;
}

async function readBranchCommits(
  binary: string,
  project: string,
  branch: string,
  maxPages = 10,
): Promise<{ items: NormalizedCommit[]; next: string | null }> {
  const items: NormalizedCommit[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const args = ["commit", "list", project, branch, "--detail", "--limit", "1000"];
    if (cursor) args.push("--cursor", cursor);
    const res = await runLayerfsJson<{
      items: RawCommitItem[];
      next_cursor?: string | null;
    }>(binary, args);
    if (!res.ok) break;
    items.push(...res.data.items.map((c) => normalizeCommit(c, branch)));
    cursor = res.data.next_cursor ?? null;
    if (!cursor) break;
  }
  return { items, next: cursor };
}

async function readProjectHistory(binary: string, project: string) {
  const allBranches = await readAllBranches(binary, project);
  if (allBranches === null) return null;

  const branches = allBranches.map((b) => ({
    name: b.branch,
    head: b.commit ?? null,
    forkedFrom: b.forked_from ?? null,
    base: b.base ?? null,
  }));

  const ordered = [
    ...branches.filter((b) => b.name === "main"),
    ...branches.filter((b) => b.name !== "main"),
  ];

  const pages: Record<
    string,
    { items: NormalizedCommit[]; next: string | null; head: string | null }
  > = {};

  await mapBounded(ordered, 6, async (b) => {
    if (b.name !== "main" && b.head && b.forkedFrom && b.head === b.forkedFrom) {
      pages[b.name] = { items: [], next: null, head: b.head };
      return;
    }
    const page = await readBranchCommits(binary, project, b.name, 10);
    pages[b.name] = {
      items: page.items,
      next: page.next,
      head: b.head,
    };
  });

  // dsh-layerfs #129: a Layer's time is its source Commit's when Layer itself has no created_at.
  const byId = new Map<string, NormalizedCommit>();
  for (const page of Object.values(pages)) {
    for (const c of page.items) {
      if (!byId.has(c.id)) byId.set(c.id, c);
    }
  }
  for (const c of pages.main?.items ?? []) {
    if (c.at == null && c.sourceCommit) {
      const src = byId.get(c.sourceCommit);
      if (src?.at != null) c.at = src.at;
    }
  }

  let latestCommit: NormalizedCommit | null = null;
  for (const c of byId.values()) {
    if (!latestCommit) {
      latestCommit = c;
    } else if (c.at != null && (latestCommit.at == null || c.at > latestCommit.at)) {
      latestCommit = c;
    }
  }

  return {
    project,
    branches,
    pages,
    commitCount: byId.size,
    latestCommit,
  };
}

async function hasExternalCallSince(
  callsLogPath: string,
  fromOffset: number,
): Promise<{ nextOffset: number; external: boolean }> {
  try {
    const info = await stat(callsLogPath);
    const size = info.size;
    if (size <= fromOffset) {
      return { nextOffset: size, external: false };
    }
    const readLen = Math.min(size - fromOffset, 256 * 1024);
    const start = size - readLen;
    const fh = await open(callsLogPath, "r");
    try {
      const buf = Buffer.alloc(readLen);
      const { bytesRead } = await fh.read(buf, 0, readLen, start);
      const text = buf.subarray(0, bytesRead).toString("utf8");
      const lines = text.split("\n");
      let external = false;
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as { caller?: unknown };
          if (parsed.caller !== DEFAULT_CALLER) {
            external = true;
            break;
          }
        } catch {
          // Ignore partial trailing line.
        }
      }
      return { nextOffset: size, external };
    } finally {
      await fh.close();
    }
  } catch {
    return { nextOffset: fromOffset, external: false };
  }
}

async function* streamCallsEvents(callsLogPath: string): AsyncGenerator<string> {
  yield `event: ready\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`;

  let offset = 0;
  try {
    offset = (await stat(callsLogPath)).size;
  } catch {
    offset = 0;
  }

  const dir = path.dirname(callsLogPath);
  const targetName = path.basename(callsLogPath);
  let notify: (() => void) | null = null;
  let dirty = false;
  let watcher: ReturnType<typeof watch> | null = null;

  try {
    watcher = watch(dir, (_eventType, filename) => {
      if (!filename || filename === targetName) {
        dirty = true;
        notify?.();
      }
    });
    watcher.on("error", () => {});
  } catch {
    // Fallback to periodic keepalives.
  }

  const startedAt = Date.now();
  const maxDurationMs = 5 * 60 * 1000;

  try {
    while (Date.now() - startedAt < maxDurationMs) {
      if (!dirty) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            notify = null;
            resolve();
          }, 15_000);
          notify = () => {
            clearTimeout(timer);
            notify = null;
            resolve();
          };
        });
      }
      if (dirty) {
        dirty = false;
        // Brief coalesce window to absorb multi-line bursts.
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
        const res = await hasExternalCallSince(callsLogPath, offset);
        offset = res.nextOffset;
        if (res.external) {
          yield `event: calls\ndata: ${JSON.stringify({ at: new Date().toISOString() })}\n\n`;
        }
      } else {
        yield `: keepalive\n\n`;
      }
    }
  } finally {
    watcher?.close();
  }
}

export default {
  modules: {
    Workbench: {
      create({ use }) {
        const host = use.host;
        let stateLock: Promise<unknown> = Promise.resolve();
        const withStateLock = <T>(fn: () => Promise<T>): Promise<T> => {
          const next = stateLock.then(fn);
          stateLock = next.catch(() => undefined);
          return next;
        };
        const readState = (): PersistedState => normalizeState(host.getState());

        return {
          api: {
            main: {
              async handle(req): Promise<WorkbenchResponse> {
                const state = readState();
                const binary = await resolveLayerfsBinary(state.runtimePath);

                if (req.method === "GET" && req.path === "/events") {
                  return {
                    status: 200,
                    headers: {
                      "content-type": "text/event-stream; charset=utf-8",
                      "cache-control": "no-cache",
                    },
                    stream: streamCallsEvents(resolveCallsLogPath()),
                  };
                }

                if (req.method === "GET" && req.path === "/runtime") {
                  const version = await runLayerfsJson<LayerfsVersion>(binary, ["--version"], {
                    caller: null,
                  });
                  return {
                    body: {
                      configuredPath: state.runtimePath,
                      resolvedBinary: binary,
                      version: version.ok ? version.data : null,
                      error: version.ok ? null : version.error,
                    },
                  };
                }

                if (req.method === "POST" && req.path === "/runtime") {
                  const body = req.body as Record<string, unknown> | null;
                  const nextPath =
                    body && typeof body.runtimePath === "string" ? body.runtimePath.trim() : "";
                  const saved = await withStateLock(async () => {
                    const current = readState();
                    current.runtimePath = nextPath || null;
                    await host.setState(current);
                    return current;
                  });
                  const resolved = await resolveLayerfsBinary(saved.runtimePath);
                  const version = await runLayerfsJson<LayerfsVersion>(resolved, ["--version"], {
                    caller: null,
                  });
                  return {
                    body: {
                      configuredPath: saved.runtimePath,
                      resolvedBinary: resolved,
                      version: version.ok ? version.data : null,
                      error: version.ok ? null : version.error,
                    },
                  };
                }

                if (req.method === "GET" && req.path === "/overview") {
                  const [
                    version,
                    machinesRes,
                    storesRes,
                    projectsRes,
                    sandboxesRes,
                    workspacesRes,
                    callsRes,
                    doctorRes,
                  ] = await Promise.all([
                    runLayerfsJson<LayerfsVersion>(binary, ["--version"], { caller: null }),
                    runLayerfsJson<{ items: RawMachine[] }>(binary, [
                      "machine",
                      "list",
                      "--with",
                      "live",
                    ]),
                    runLayerfsJson<{ items: RawStore[] }>(binary, ["store", "list"]),
                    runLayerfsJson<{ items: Array<{ project: string }> }>(binary, [
                      "project",
                      "list",
                    ]),
                    runLayerfsJson<{ items: Array<{ sandbox: string; stores: string[] }> }>(
                      binary,
                      ["sandbox", "list"],
                    ),
                    runLayerfsJson<{ items: RawWorkspace[] }>(binary, ["workspace", "list"]),
                    runLayerfsJson<{ items: unknown[] }>(binary, ["home", "log", "--limit", "50"]),
                    runLayerfsJson<Record<string, unknown>>(binary, ["home", "doctor"]),
                  ]);

                  if (!version.ok) {
                    return {
                      body: {
                        available: false,
                        binary,
                        checkedAt: new Date().toISOString(),
                        error: version.error,
                        machines: [],
                        stores: [],
                        projects: [],
                        sandboxes: [],
                        workspaces: [],
                        calls: [],
                        doctor: null,
                        sessions: state.sessions,
                      },
                    };
                  }

                  const rawMachines = machinesRes.ok ? machinesRes.data.items : [];
                  const rawStores = storesRes.ok ? storesRes.data.items : [];
                  const rawProjects = projectsRes.ok ? projectsRes.data.items : [];
                  const rawSandboxes = sandboxesRes.ok ? sandboxesRes.data.items : [];
                  const rawWorkspaces = workspacesRes.ok ? workspacesRes.data.items : [];

                  const storeBytes = new Map<string, number>();
                  const sandboxBytes = new Map<string, number>();
                  const machines = await mapBounded(rawMachines, 3, async (m) => {
                    const running = m.state !== "broken" && m.state !== "stopped";
                    const statsRes = running
                      ? await runLayerfsJson<RawMachineStats>(binary, [
                          "machine",
                          "stats",
                          m.machine,
                          "--with",
                          "space",
                        ])
                      : null;
                    const stats = statsRes?.ok ? statsRes.data : null;
                    for (const s of stats?.space?.stores ?? []) {
                      storeBytes.set(s.store, s.allocated_bytes);
                    }
                    for (const sb of stats?.space?.sandboxes ?? []) {
                      sandboxBytes.set(sb.sandbox, sb.allocated_bytes);
                    }
                    const holdsStores = rawStores.filter((s) => s.machine === m.machine).length;
                    const holdsSandboxes = rawSandboxes.filter((sb) =>
                      sb.stores.some((sn) =>
                        rawStores.some((rs) => rs.store === sn && rs.machine === m.machine),
                      ),
                    ).length;
                    return {
                      ...m,
                      running,
                      holdsStores,
                      holdsSandboxes,
                      stats,
                    };
                  });

                  const stores = await mapBounded(rawStores, 4, async (s) => {
                    const detailRes = await runLayerfsJson<RawStoreDetail>(binary, [
                      "store",
                      "get",
                      s.store,
                      "--with",
                      "live,stats",
                    ]);
                    const stats = detailRes.ok ? (detailRes.data.stats ?? null) : null;
                    return {
                      ...s,
                      state: detailRes.ok ? (detailRes.data.state ?? "ready") : "ready",
                      allocatedBytes: storeBytes.get(s.store) ?? stats?.file_bytes ?? null,
                      stats,
                    };
                  });

                  const sandboxes = rawSandboxes.map((sb) => ({
                    ...sb,
                    allocatedBytes: sandboxBytes.get(sb.sandbox) ?? null,
                  }));

                  const projects = await mapBounded(rawProjects, 4, async ({ project }) => {
                    const [storeName, projName] = project.split("/");
                    const [statsRes, hist] = await Promise.all([
                      runLayerfsJson<{ file_count?: number; dir_count?: number; size?: number }>(
                        binary,
                        ["project", "stats", project],
                      ),
                      readProjectHistory(binary, project),
                    ]);
                    const latestCommit = hist?.latestCommit ?? null;
                    const workspaceCount = rawWorkspaces.filter((w) => w.project === project).length;
                    const sessionCount = state.sessions.filter((s) => s.project === project).length;
                    return {
                      project,
                      store: storeName || "",
                      name: projName || project,
                      branchCount: hist?.branches.length ?? 0,
                      commitCount: hist?.commitCount ?? 0,
                      workspaceCount,
                      sessionCount,
                      size: statsRes.ok ? (statsRes.data.size ?? null) : null,
                      fileCount: statsRes.ok ? (statsRes.data.file_count ?? null) : null,
                      latestBranch: latestCommit?.branch ?? "main",
                      latestMessage: latestCommit?.message ?? null,
                      latestCaller: latestCommit?.caller ?? null,
                      latestAt: latestCommit?.at ?? null,
                    };
                  });

                  return {
                    headers: NO_STORE_HEADERS,
                    body: {
                      available: true,
                      binary,
                      checkedAt: new Date().toISOString(),
                      version: version.data,
                      machines,
                      stores,
                      projects,
                      sandboxes,
                      workspaces: rawWorkspaces,
                      calls: callsRes.ok ? callsRes.data.items : [],
                      doctor: doctorRes.ok ? doctorRes.data : null,
                      sessions: state.sessions,
                    },
                  };
                }

                if (req.method === "GET" && req.path === "/history") {
                  const project = queryParam(req.query, "project");
                  if (!project || !isSafeName(project)) {
                    return { status: 400, body: { error: "Invalid or missing project parameter." } };
                  }
                  const hist = await readProjectHistory(binary, project);
                  if (!hist) {
                    return {
                      status: 502,
                      headers: NO_STORE_HEADERS,
                      body: { error: `Could not read branches for ${project}` },
                    };
                  }
                  return {
                    headers: NO_STORE_HEADERS,
                    body: {
                      project: hist.project,
                      branches: hist.branches,
                      pages: hist.pages,
                      commitCount: hist.commitCount,
                    },
                  };
                }

                if (req.method === "GET" && req.path === "/commit") {
                  const project = queryParam(req.query, "project");
                  const branch = queryParam(req.query, "branch");
                  const commit = queryParam(req.query, "commit");
                  const fromParam = queryParam(req.query, "from");
                  if (
                    !project ||
                    !isSafeName(project) ||
                    !branch ||
                    !isSafeName(branch) ||
                    !commit ||
                    !isSafeName(commit)
                  ) {
                    return { status: 400, body: { error: "Invalid commit query parameters." } };
                  }

                  const detailRes = await runLayerfsJson<RawCommitItem>(binary, [
                    "commit",
                    "get",
                    project,
                    commit,
                    "--branch",
                    branch,
                    "--detail",
                  ]);
                  if (!detailRes.ok) return { status: 502, body: { error: detailRes.error } };
                  const item = normalizeCommit(detailRes.data, branch);
                  const compareBase = fromParam || item.parent || item.base || null;

                  let changes: Array<{ path: string; kind: string }> | null = null;
                  if (compareBase && compareBase !== item.id && isSafeName(compareBase)) {
                    const diffRes = await runLayerfsJson<{
                      items: Array<{ path: string; change?: string; kind?: string }>;
                    }>(binary, [
                      "commit",
                      "diff",
                      project,
                      item.id,
                      "--from",
                      compareBase,
                      "--limit",
                      "200",
                    ]);
                    if (diffRes.ok) {
                      changes = diffRes.data.items.map((x) => ({
                        path: x.path,
                        kind: x.change ?? x.kind ?? "modified",
                      }));
                    }
                  }

                  return { body: { item, compareBase, changes } };
                }

                if (req.method === "GET" && req.path === "/diff") {
                  const project = queryParam(req.query, "project");
                  const ref = queryParam(req.query, "ref");
                  const from = queryParam(req.query, "from") || "main";
                  const filePath = queryParam(req.query, "path");
                  if (
                    !project ||
                    !isSafeName(project) ||
                    !ref ||
                    !isSafeName(ref) ||
                    !isSafeName(from)
                  ) {
                    return { status: 400, body: { error: "Invalid diff parameters." } };
                  }
                  const args = [
                    "commit",
                    "diff",
                    project,
                    ref,
                    "--from",
                    from,
                    "--with",
                    "patch",
                    "--limit",
                    "60",
                  ];
                  if (filePath && isSafeTreePath(filePath)) {
                    args.push("--path", filePath);
                  }
                  const res = await runLayerfsJson<{
                    items: Array<{
                      path: string;
                      change?: string;
                      hunks?: Array<{
                        op: string;
                        text: string;
                        left_line?: number;
                        right_line?: number;
                      }>;
                    }>;
                  }>(binary, args);
                  if (!res.ok) return { status: 502, body: { error: res.error } };
                  return { body: { project, ref, from, items: res.data.items } };
                }

                if (req.method === "GET" && req.path === "/files") {
                  const project = queryParam(req.query, "project");
                  const branch = queryParam(req.query, "branch") || "main";
                  const dirPath = queryParam(req.query, "path") || "/";
                  const at = queryParam(req.query, "at");
                  if (
                    !project ||
                    !isSafeName(project) ||
                    !isSafeName(branch) ||
                    !isSafeTreePath(dirPath)
                  ) {
                    return { status: 400, body: { error: "Invalid files parameters." } };
                  }
                  const args = ["file", "list", project, branch, dirPath];
                  if (at && isSafeName(at)) args.push("--at", at);
                  const res = await runLayerfsJson<{
                    items: Array<{ path: string; type: string; size?: number }>;
                  }>(binary, args);
                  if (!res.ok) return { status: 502, body: { error: res.error } };
                  return { body: { project, branch, path: dirPath, items: res.data.items } };
                }

                if (req.method === "GET" && req.path === "/file") {
                  const project = queryParam(req.query, "project");
                  const branch = queryParam(req.query, "branch") || "main";
                  const filePath = queryParam(req.query, "path");
                  const at = queryParam(req.query, "at");
                  if (
                    !project ||
                    !isSafeName(project) ||
                    !isSafeName(branch) ||
                    !filePath ||
                    !isSafeTreePath(filePath)
                  ) {
                    return { status: 400, body: { error: "Invalid file read parameters." } };
                  }
                  const args = [
                    "file",
                    "read",
                    project,
                    branch,
                    filePath,
                    "--line",
                    "1",
                    "--limit",
                    "500",
                  ];
                  if (at && isSafeName(at)) args.push("--at", at);
                  const res = await runLayerfsJson<{
                    text?: string;
                    binary?: boolean;
                    size?: number;
                    commit?: string;
                    next_line?: number | null;
                  }>(binary, args);
                  if (!res.ok) return { status: 502, body: { error: res.error } };
                  return { body: { project, branch, path: filePath, ...res.data } };
                }

                if (req.method === "GET" && req.path === "/file-history") {
                  const project = queryParam(req.query, "project");
                  const branch = queryParam(req.query, "branch") || "main";
                  const filePath = queryParam(req.query, "path");
                  if (
                    !project ||
                    !isSafeName(project) ||
                    !isSafeName(branch) ||
                    !filePath ||
                    !isSafeTreePath(filePath)
                  ) {
                    return { status: 400, body: { error: "Invalid file-history parameters." } };
                  }
                  const res = await runLayerfsJson<{
                    items: Array<{ commit: string; change?: string; message?: string | null }>;
                  }>(binary, ["file", "history", project, branch, filePath]);
                  if (!res.ok) return { status: 502, body: { error: res.error } };
                  return { body: { project, branch, path: filePath, items: res.data.items } };
                }

                if (req.method === "GET" && req.path === "/calls") {
                  const limitRaw = Number.parseInt(queryParam(req.query, "limit") || "60", 10);
                  const limit = Number.isFinite(limitRaw)
                    ? Math.min(Math.max(limitRaw, 1), 200)
                    : 60;
                  const caller = queryParam(req.query, "caller");
                  const project = queryParam(req.query, "project");
                  const args = ["home", "log", "--limit", String(limit)];
                  if (caller && isSafeName(caller)) args.push("--by", caller);
                  if (project && isSafeName(project)) args.push("--project", project);
                  const res = await runLayerfsJson<{ items: unknown[]; next_cursor?: string }>(
                    binary,
                    args,
                  );
                  if (!res.ok) return { status: 502, body: { error: res.error } };
                  return {
                    body: { items: res.data.items, nextCursor: res.data.next_cursor ?? null },
                  };
                }

                if (req.method === "GET" && req.path === "/doctor") {
                  const res = await runLayerfsJson<Record<string, unknown>>(binary, [
                    "home",
                    "doctor",
                  ]);
                  if (!res.ok) return { status: 502, body: { error: res.error } };
                  return { body: res.data };
                }

                if (req.method === "POST" && req.path === "/stores/create") {
                  const body = req.body as Record<string, unknown> | null;
                  const name = typeof body?.name === "string" ? body.name.trim() : "";
                  const machine =
                    typeof body?.machine === "string" && body.machine.trim()
                      ? body.machine.trim()
                      : "macos-host";
                  if (!name || !isSafeName(name) || !isSafeName(machine)) {
                    return { status: 400, body: { error: "Invalid store name or machine." } };
                  }
                  const res = await runLayerfsJson<Record<string, unknown>>(
                    binary,
                    ["store", "create", name, "--machine", machine],
                    { caller: DEFAULT_CALLER },
                  );
                  if (!res.ok) return { status: 409, body: { error: res.error } };
                  return { status: 201, body: res.data };
                }

                if (req.method === "POST" && req.path === "/branches/fork") {
                  const body = req.body as Record<string, unknown> | null;
                  const project = typeof body?.project === "string" ? body.project.trim() : "";
                  const name = typeof body?.name === "string" ? body.name.trim() : "";
                  const from =
                    typeof body?.from === "string" && body.from.trim() ? body.from.trim() : "main";
                  if (
                    !project ||
                    !isSafeName(project) ||
                    !name ||
                    !isSafeName(name) ||
                    !isSafeName(from)
                  ) {
                    return { status: 400, body: { error: "Invalid fork parameters." } };
                  }
                  const res = await runLayerfsJson<Record<string, unknown>>(
                    binary,
                    ["branch", "fork", project, name, from],
                    { caller: DEFAULT_CALLER },
                  );
                  if (!res.ok) return { status: 409, body: { error: res.error } };
                  return { status: 201, body: res.data };
                }

                if (req.method === "POST" && req.path === "/sessions") {
                  const body = req.body as Record<string, unknown> | null;
                  const project = typeof body?.project === "string" ? body.project.trim() : "";
                  const branch = typeof body?.branch === "string" ? body.branch.trim() : "";
                  const prompt = typeof body?.prompt === "string" ? body.prompt.trim() : "";
                  if (!project || !isSafeName(project) || !branch || !isSafeName(branch)) {
                    return { status: 400, body: { error: "Project and branch are required." } };
                  }
                  const { sessionId } = await host.createSession();
                  const caller = `penguin_${sessionId.slice(0, 12)}`;
                  const binding: SessionBinding = {
                    sessionId,
                    project,
                    branch,
                    createdAt: new Date().toISOString(),
                  };
                  await withStateLock(async () => {
                    const current = readState();
                    current.sessions.unshift(binding);
                    if (current.sessions.length > 50) current.sessions.length = 50;
                    await host.setState(current);
                  });
                  if (prompt) {
                    const contextPrompt = `Work in LayerFS project \`${project}\` on branch \`${branch}\` using \`--caller ${caller}\`.\n\n${prompt}`;
                    await host.run(sessionId, [{ text: contextPrompt }]);
                  }
                  return { status: 201, body: binding };
                }

                return { status: 404, body: { error: `Unknown route: ${req.method} ${req.path}` } };
              },
            },
          },
        };
      },
    },
  },
} satisfies WorkbenchPackage;
