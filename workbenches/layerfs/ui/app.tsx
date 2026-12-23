import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Button, EmptyState, Input, Pill, Spinner } from "@prismshadow/penguin-ui";
import { ProjectHistoryView } from "./history-graph.js";
import { ProjectStatsView } from "./stats-view.js";
import { TabBar, useTabEnter } from "./tab-bar.js";
import type {
  DoctorCheck,
  FileEntry,
  FileHistoryEntry,
  HistoryPayload,
  OverviewPayload,
} from "./types.js";

type HomeTab = "projects" | "stores" | "machines";
type ProjectTab = "files" | "history" | "workspaces" | "stats";

type Route =
  | { kind: "home"; tab: HomeTab }
  | { kind: "store"; store: string }
  | { kind: "project"; project: string; tab: ProjectTab };

function formatBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let u = -1;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

function formatAgo(ms: number | null | undefined, zh: boolean): string {
  if (ms == null) return "—";
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return zh ? "刚刚" : "just now";
  if (mins < 60) return zh ? `${mins} 分钟前` : `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return zh ? `${hrs} 小时前` : `${hrs} h ago`;
  const days = Math.floor(hrs / 24);
  return zh ? `${days} 天前` : `${days} d ago`;
}

function LayerfsMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 200 200" aria-hidden="true" className="lf-brand-mark">
      <path
        d="M88.5 22 L111.5 22 L170 135 L148.5 135 L100 49.5 L51.5 135 L30 135 Z"
        fill="var(--lf-mark-light)"
        stroke="var(--lf-mark-light)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M27 161 L57 161 L100 117 L143 161 L173 161"
        fill="none"
        stroke="var(--lf-mark-dark)"
        strokeWidth="11"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="100" cy="117" r="15.5" fill="var(--lf-mark-dark)" />
      <circle cx="27" cy="161" r="15.5" fill="var(--lf-mark-dark)" />
      <circle cx="173" cy="161" r="15.5" fill="var(--lf-mark-dark)" />
    </svg>
  );
}

function PenguinMark({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 2.5c-3.7 0-6.2 2.8-6.2 6.8 0 1.4.2 2.6-.9 4.5-.6 1-.3 2.1.6 2.5.4.2.9.2 1.3.1.9 2.2 2.8 3.6 5.2 3.6s4.3-1.4 5.2-3.6c.4.1.9.1 1.3-.1.9-.4 1.2-1.5.6-2.5-1.1-1.9-.9-3.1-.9-4.5 0-4-2.5-6.8-6.2-6.8Z"
        fill="var(--lf-mark-dark)"
      />
      <ellipse cx="12" cy="14.2" rx="3.4" ry="4.1" fill="var(--ui-surface)" />
      <circle cx="9.7" cy="8.6" r="1" fill="var(--ui-surface)" />
      <circle cx="14.3" cy="8.6" r="1" fill="var(--ui-surface)" />
      <path d="M10.4 10.6h3.2L12 12.6l-1.6-2Z" fill="#f5ad53" />
    </svg>
  );
}

function StoreGlyph({ engine }: { engine?: string }) {
  if (engine === "postgresql") {
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <ellipse cx="8" cy="4" rx="5.5" ry="2.2" stroke="var(--lf-tone-info-dot)" strokeWidth="1.4" />
        <path
          d="M2.5 4v8c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2V4M2.5 8c0 1.2 2.5 2.2 5.5 2.2s5.5-1 5.5-2.2"
          stroke="var(--lf-tone-info-dot)"
          strokeWidth="1.4"
        />
      </svg>
    );
  }
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="2.5" fill="var(--lf-tone-info-dot)" />
      <path d="M5 6.5h6M5 9.5h4" stroke="#fff" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function PlatformIcon({ platform, machine }: { platform: string; machine: string }) {
  if (platform === "docker") {
    return (
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="4" y="9" width="3" height="3" rx="0.5" fill="var(--lf-tone-info-dot)" />
        <rect x="8" y="9" width="3" height="3" rx="0.5" fill="var(--lf-tone-info-dot)" />
        <rect x="12" y="9" width="3" height="3" rx="0.5" fill="var(--lf-tone-info-dot)" />
        <rect x="8" y="5" width="3" height="3" rx="0.5" fill="var(--lf-tone-info-dot)" />
        <path
          d="M2.5 13.5h17c0 3.8-2.8 6.5-7.8 6.5-5.2 0-8.6-2.6-9.2-6.5Z"
          fill="var(--lf-tone-info-dot)"
          opacity="0.88"
        />
      </svg>
    );
  }
  if (machine.includes("macos") || platform === "host") {
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M16.4 12.7c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.7-1.3-.1-2.5.8-3.1.8-.6 0-1.6-.7-2.7-.7-1.4 0-2.6.8-3.3 2-1.4 2.5-.4 6.1 1 8.1.7 1 1.5 2.1 2.5 2 1 0 1.4-.6 2.6-.6 1.2 0 1.6.6 2.7.6 1.1 0 1.8-1 2.4-2 .8-1.1 1.1-2.2 1.1-2.3 0-.1-2-.8-2-3Zm-2-6.1c.5-.7.9-1.6.8-2.6-.8 0-1.8.5-2.3 1.2-.5.6-.9 1.6-.8 2.5.9.1 1.8-.4 2.3-1.1Z" />
      </svg>
    );
  }
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="4" y="4" width="16" height="16" rx="4" fill="var(--lf-tone-info-dot)" />
      <path d="M9.5 8v8h5" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function App() {
  const [zh, setZh] = useState(() =>
    (document.documentElement.lang || "").toLowerCase().startsWith("zh"),
  );
  const tr = useCallback((z: string, e: string) => (zh ? z : e), [zh]);

  useEffect(() => {
    const mo = new MutationObserver(() => {
      setZh((document.documentElement.lang || "").toLowerCase().startsWith("zh"));
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
    return () => mo.disconnect();
  }, []);

  const [overview, setOverview] = useState<OverviewPayload | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [liveConnected, setLiveConnected] = useState(false);
  const overviewReqGen = useRef(0);
  const lastFocusRefresh = useRef(0);

  // Navigation stack with Back / Forward buttons (< >) matching dsh-layerfs!
  const [stack, setStack] = useState<Route[]>([{ kind: "home", tab: "projects" }]);
  const [stackIdx, setStackIdx] = useState(0);
  const route = stack[stackIdx]!;

  const pushRoute = useCallback((next: Route) => {
    setStack((prev) => [...prev.slice(0, stackIdx + 1), next]);
    setStackIdx((i) => i + 1);
  }, [stackIdx]);

  const replaceRoute = useCallback((next: Route) => {
    setStack((prev) => {
      const copy = [...prev];
      copy[stackIdx] = next;
      return copy;
    });
  }, [stackIdx]);

  const canBack = stackIdx > 0;
  const canForward = stackIdx < stack.length - 1;
  const goBack = () => {
    if (canBack) setStackIdx((i) => i - 1);
  };
  const goForward = () => {
    if (canForward) setStackIdx((i) => i + 1);
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpQuery, setJumpQuery] = useState("");
  const [jumpCursor, setJumpCursor] = useState(0);

  // Modals
  const [logsOpen, setLogsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [newStoreOpen, setNewStoreOpen] = useState(false);
  const [newStoreName, setNewStoreName] = useState("");
  const [newStoreMachine, setNewStoreMachine] = useState("macos-host");
  const [newStoreBusy, setNewStoreBusy] = useState(false);
  const [newStoreErr, setNewStoreErr] = useState<string | null>(null);
  const [runtimeInput, setRuntimeInput] = useState("");
  const [runtimeSaving, setRuntimeSaving] = useState(false);

  // Project History (guarded by request generation + AbortController to prevent cross-project races)
  const activeProject = route.kind === "project" ? route.project : null;
  const activeProjectRef = useRef<string | null>(activeProject);
  activeProjectRef.current = activeProject;
  const historyReqGen = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);
  const [history, setHistory] = useState<HistoryPayload | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  // Project Files
  const [filesBranch, setFilesBranch] = useState("main");
  const [filesAt, setFilesAt] = useState<string | undefined>(undefined);
  const [filesDir, setFilesDir] = useState("/");
  const [filesFilter, setFilesFilter] = useState("");
  const [fileEntries, setFileEntries] = useState<FileEntry[]>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileSubTab, setFileSubTab] = useState<"code" | "history">("code");
  const [fileContent, setFileContent] = useState<{
    text?: string;
    binary?: boolean;
    commit?: string;
  } | null>(null);
  const [fileHistory, setFileHistory] = useState<FileHistoryEntry[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);

  // New Session dialog
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  const [sessionPrompt, setSessionPrompt] = useState("");
  const [sessionBranch, setSessionBranch] = useState("main");
  const [sessionBusy, setSessionBusy] = useState(false);

  const homePanelRef = useRef<HTMLDivElement>(null);
  const projPanelRef = useRef<HTMLDivElement>(null);
  useTabEnter(homePanelRef, route.kind === "home" ? route.tab : "");
  useTabEnter(projPanelRef, route.kind === "project" ? route.tab : "");

  const loadOverview = useCallback(async () => {
    const gen = ++overviewReqGen.current;
    setOverviewLoading(true);
    try {
      const res = await fetch("../api/overview", { cache: "no-store" });
      const data = (await res.json()) as OverviewPayload;
      if (overviewReqGen.current !== gen) return;
      setOverview(data);
      setOverviewError(null);
      setRuntimeInput((prev) => prev || data.binary || "");
    } catch (e) {
      if (overviewReqGen.current !== gen) return;
      setOverviewError(e instanceof Error ? e.message : String(e));
    } finally {
      if (overviewReqGen.current === gen) setOverviewLoading(false);
    }
  }, []);

  const loadHistory = useCallback(async (project: string, options?: { keepExisting?: boolean }) => {
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    const gen = ++historyReqGen.current;

    if (!options?.keepExisting) {
      setHistory((prev) => (prev?.project === project ? prev : null));
    }
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const res = await fetch(`../api/history?project=${encodeURIComponent(project)}`, {
        signal: controller.signal,
        cache: "no-store",
      });
      const data = (await res.json()) as HistoryPayload & { error?: { message?: string } | string };
      if (historyReqGen.current !== gen || activeProjectRef.current !== project) return;
      if (!res.ok) {
        const msg =
          typeof data.error === "string"
            ? data.error
            : data.error?.message || `HTTP ${res.status}`;
        throw new Error(msg);
      }
      if (data.project !== project) return;
      setHistory(data);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      if (historyReqGen.current !== gen || activeProjectRef.current !== project) return;
      setHistoryError(e instanceof Error ? e.message : String(e));
    } finally {
      if (historyReqGen.current === gen) {
        setHistoryLoading(false);
      }
    }
  }, []);

  const loadDir = useCallback(
    async (project: string, branch: string, dirPath: string, at?: string) => {
      setFilesLoading(true);
      try {
        const qs = new URLSearchParams({ project, branch, path: dirPath });
        if (at) qs.set("at", at);
        const res = await fetch(`../api/files?${qs.toString()}`);
        if (res.ok) {
          const data = (await res.json()) as { items: FileEntry[] };
          const sorted = [...data.items].sort((a, b) => {
            if (a.type === "dir" && b.type !== "dir") return -1;
            if (a.type !== "dir" && b.type === "dir") return 1;
            return a.path.localeCompare(b.path);
          });
          setFileEntries(sorted);
        }
      } finally {
        setFilesLoading(false);
      }
    },
    [],
  );

  const loadFile = useCallback(
    async (project: string, branch: string, filePath: string, at?: string) => {
      setSelectedFile(filePath);
      setFileSubTab("code");
      setFileContent(null);
      setFileHistory([]);
      const qs = new URLSearchParams({ project, branch, path: filePath });
      if (at) qs.set("at", at);
      const [fileRes, histRes] = await Promise.all([
        fetch(`../api/file?${qs.toString()}`),
        fetch(
          `../api/file-history?project=${encodeURIComponent(project)}&branch=${encodeURIComponent(branch)}&path=${encodeURIComponent(filePath)}`,
        ),
      ]);
      if (fileRes.ok) {
        setFileContent((await fileRes.json()) as { text?: string; binary?: boolean; commit?: string });
      }
      if (histRes.ok) {
        const h = (await histRes.json()) as { items: FileHistoryEntry[] };
        setFileHistory(h.items);
      }
    },
    [],
  );

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Refresh overview whenever user returns to Home or focuses the tab.
  useEffect(() => {
    if (route.kind === "home") {
      void loadOverview();
    }
  }, [route.kind, loadOverview]);

  useEffect(() => {
    const syncOnReturn = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastFocusRefresh.current < 2000) return;
      lastFocusRefresh.current = now;
      void loadOverview();
      if (activeProjectRef.current) {
        void loadHistory(activeProjectRef.current, { keepExisting: true });
      }
    };
    window.addEventListener("focus", syncOnReturn);
    document.addEventListener("visibilitychange", syncOnReturn);
    return () => {
      window.removeEventListener("focus", syncOnReturn);
      document.removeEventListener("visibilitychange", syncOnReturn);
    };
  }, [loadOverview, loadHistory]);

  useEffect(() => {
    if (!activeProject) {
      historyAbortRef.current?.abort();
      historyReqGen.current++;
      setHistory(null);
      setHistoryError(null);
      setHistoryLoading(false);
      return;
    }
    setHistory(null);
    setHistoryError(null);
    void loadHistory(activeProject);
    return () => {
      historyAbortRef.current?.abort();
    };
  }, [activeProject, loadHistory]);

  useEffect(() => {
    if (activeProject && route.kind === "project" && route.tab === "files") {
      void loadDir(activeProject, filesBranch, filesDir, filesAt);
    }
  }, [activeProject, route, filesBranch, filesDir, filesAt, loadDir]);

  // Live SSE auto-refresh (only fires on external LayerFS calls, never our own reads)
  useEffect(() => {
    const source = new EventSource("../api/events");
    source.addEventListener("ready", () => setLiveConnected(true));
    source.addEventListener("calls", () => {
      void loadOverview();
      if (activeProjectRef.current) {
        void loadHistory(activeProjectRef.current, { keepExisting: true });
      }
    });
    source.onerror = () => setLiveConnected(false);
    return () => source.close();
  }, [loadOverview, loadHistory]);

  // Global Cmd+K / Ctrl+K Jump Palette shortcut
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setJumpOpen((v) => !v);
        setJumpQuery("");
        setJumpCursor(0);
      } else if (e.key === "Escape") {
        if (jumpOpen) setJumpOpen(false);
        else if (logsOpen) setLogsOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (newStoreOpen) setNewStoreOpen(false);
        else if (sessionModalOpen) setSessionModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [jumpOpen, logsOpen, settingsOpen, newStoreOpen, sessionModalOpen]);

  const openProject = (proj: string, tab: ProjectTab = "history") => {
    setFilesBranch("main");
    setFilesDir("/");
    setFilesAt(undefined);
    setSelectedFile(null);
    setFileContent(null);
    pushRoute({ kind: "project", project: proj, tab });
  };

  const openStore = (storeName: string) => {
    pushRoute({ kind: "store", store: storeName });
  };

  const handleFork = async (name: string, from: string) => {
    if (!activeProject) return;
    const res = await fetch("../api/branches/fork", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ project: activeProject, name, from }),
    });
    const data = (await res.json()) as { error?: { message?: string } | string };
    if (!res.ok) {
      throw new Error(
        typeof data.error === "string"
          ? data.error
          : data.error?.message || `HTTP ${res.status}`,
      );
    }
    await loadHistory(activeProject);
    void loadOverview();
  };

  const handleCreateStore = async () => {
    const clean = newStoreName.trim();
    if (!clean) return;
    setNewStoreBusy(true);
    setNewStoreErr(null);
    try {
      const res = await fetch("../api/stores/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: clean, machine: newStoreMachine }),
      });
      const data = (await res.json()) as { error?: { message?: string } | string };
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string"
            ? data.error
            : data.error?.message || `HTTP ${res.status}`,
        );
      }
      setNewStoreName("");
      setNewStoreOpen(false);
      await loadOverview();
    } catch (e) {
      setNewStoreErr(e instanceof Error ? e.message : String(e));
    } finally {
      setNewStoreBusy(false);
    }
  };

  const handleCreateSession = async () => {
    if (!activeProject) return;
    setSessionBusy(true);
    try {
      const res = await fetch("../api/sessions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          project: activeProject,
          branch: sessionBranch || "main",
          prompt: sessionPrompt.trim(),
        }),
      });
      if (res.ok) {
        const created = (await res.json()) as { sessionId: string };
        setSessionModalOpen(false);
        setSessionPrompt("");
        // Ask Penguin host to navigate to the newly created session conversation!
        window.parent.postMessage(
          { type: "penguin:navigate", to: `/chat/${created.sessionId}` },
          location.origin,
        );
      }
    } finally {
      setSessionBusy(false);
    }
  };

  const handleSaveRuntime = async () => {
    setRuntimeSaving(true);
    try {
      await fetch("../api/runtime", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ runtimePath: runtimeInput.trim() }),
      });
      await loadOverview();
    } finally {
      setRuntimeSaving(false);
    }
  };

  const doctorIssues = useMemo(() => {
    const d = overview?.doctor;
    if (!d) return [] as DoctorCheck[];
    return [...(d.machines ?? []), ...(d.stores ?? []), ...(d.sandboxes ?? [])].filter(
      (c) => c.status !== "ok",
    );
  }, [overview]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = overview?.projects ?? [];
    if (!q) return list;
    return list.filter(
      (p) =>
        p.project.toLowerCase().includes(q) ||
        p.store.toLowerCase().includes(q) ||
        (p.latestMessage || "").toLowerCase().includes(q),
    );
  }, [overview, searchQuery]);

  const filteredStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = overview?.stores ?? [];
    if (!q) return list;
    return list.filter(
      (s) =>
        s.store.toLowerCase().includes(q) ||
        s.machine.toLowerCase().includes(q) ||
        s.projects.some((p) => p.toLowerCase().includes(q)),
    );
  }, [overview, searchQuery]);

  const jumpItems = useMemo(() => {
    const q = jumpQuery.trim().toLowerCase();
    const out: Array<{ kind: string; title: string; subtitle: string; run: () => void }> = [];
    for (const p of overview?.projects ?? []) {
      out.push({
        kind: tr("项目", "Project"),
        title: p.project,
        subtitle: `${p.branchCount} branches · ${formatBytes(p.size)}`,
        run: () => openProject(p.project, "history"),
      });
    }
    for (const s of overview?.stores ?? []) {
      out.push({
        kind: "Store",
        title: s.store,
        subtitle: `${s.engine} on ${s.machine} · ${s.projects.length} projects`,
        run: () => openStore(s.store),
      });
    }
    for (const m of overview?.machines ?? []) {
      out.push({
        kind: tr("机器", "Machine"),
        title: m.machine,
        subtitle: m.running ? "Running" : "Stopped",
        run: () => pushRoute({ kind: "home", tab: "machines" }),
      });
    }
    if (!q) return out;
    return out.filter(
      (i) => i.title.toLowerCase().includes(q) || i.subtitle.toLowerCase().includes(q),
    );
  }, [overview, jumpQuery, tr]);

  const currentProjectSummary = useMemo(
    () => (activeProject ? overview?.projects.find((p) => p.project === activeProject) : undefined),
    [overview, activeProject],
  );
  const currentProjectStore = useMemo(
    () =>
      currentProjectSummary
        ? overview?.stores.find((s) => s.store === currentProjectSummary.store)
        : undefined,
    [overview, currentProjectSummary],
  );

  if (overview === null && overviewLoading) {
    return (
      <div className="lf-app lf-center-state">
        <Spinner label={tr("正在连接 LayerFS…", "Connecting to LayerFS…")} />
      </div>
    );
  }

  const visibleFileEntries = fileEntries.filter((e) =>
    !filesFilter.trim()
      ? true
      : e.path.toLowerCase().includes(filesFilter.trim().toLowerCase()),
  );

  return (
    <div className="lf-app">
      {/* Top Breadcrumb Bar (exact dsh-layerfs `< > Home > Stores > store > project` + Jump ⌘K) */}
      <header className="lf-topbar">
        <div className="lf-crumbs">
          <button
            type="button"
            className="lf-nav-arrow"
            disabled={!canBack}
            onClick={goBack}
            aria-label={tr("后退", "Back")}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M10 3.5L5.5 8 10 12.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <button
            type="button"
            className="lf-nav-arrow"
            disabled={!canForward}
            onClick={goForward}
            aria-label={tr("前进", "Forward")}
          >
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M6 3.5L10.5 8 6 12.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          <button
            type="button"
            className={`lf-crumb${route.kind === "home" ? " active" : ""}`}
            onClick={() => pushRoute({ kind: "home", tab: "projects" })}
          >
            {tr("首页", "Home")}
          </button>

          {route.kind === "store" && (
            <>
              <span className="lf-crumb-sep">›</span>
              <button
                type="button"
                className="lf-crumb"
                onClick={() => pushRoute({ kind: "home", tab: "stores" })}
              >
                Stores
              </button>
              <span className="lf-crumb-sep">›</span>
              <span className="lf-crumb active">{route.store}</span>
            </>
          )}

          {route.kind === "project" && (
            <>
              <span className="lf-crumb-sep">›</span>
              <button
                type="button"
                className="lf-crumb"
                onClick={() => pushRoute({ kind: "home", tab: "stores" })}
              >
                Stores
              </button>
              <span className="lf-crumb-sep">›</span>
              <button
                type="button"
                className="lf-crumb"
                onClick={() => openStore(route.project.split("/")[0] || "")}
              >
                {route.project.split("/")[0]}
              </button>
              <span className="lf-crumb-sep">›</span>
              <span className="lf-crumb active">
                {route.project.split("/")[1] || route.project}
              </span>
            </>
          )}
        </div>

        <div className="lf-topbar-right">
          {route.kind === "home" && (
            <div className="lf-search-pill">
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                placeholder={tr("搜索项目和 Store", "Search projects and Stores")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          )}

          <button
            type="button"
            className="lf-jump-btn"
            onClick={() => {
              setJumpOpen(true);
              setJumpQuery("");
              setJumpCursor(0);
            }}
          >
            <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
              <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            <span>{tr("快速跳转", "Jump to")}</span>
            <kbd>⌘K</kbd>
          </button>

          {liveConnected && (
            <span
              className="lf-live-chip"
              title={tr("已监听 calls.jsonl 实时流", "Live SSE stream connected")}
            >
              <span className="lf-dot lf-dot-success" />
              Live
            </span>
          )}
        </div>
      </header>

      {/* ROUTE 1: HOME */}
      {route.kind === "home" && (
        <div className="lf-page">
          <TabBar
            label={tr("LayerFS 总览", "LayerFS Home")}
            active={route.tab}
            onSelect={(k) => replaceRoute({ kind: "home", tab: k as HomeTab })}
            tabs={[
              { key: "projects", label: tr("项目", "Projects") },
              { key: "stores", label: "Stores" },
              {
                key: "machines",
                label: tr("机器", "Machines"),
                tone: doctorIssues.length > 0 ? "warning" : undefined,
              },
            ]}
            actions={
              route.tab === "stores" ? (
                <Button size="sm" onClick={() => setNewStoreOpen(true)}>
                  {tr("+ 新建 Store", "+ New Store")}
                </Button>
              ) : route.tab === "machines" ? (
                <Button size="sm" onClick={() => setSettingsOpen(true)}>
                  {tr("体检本机", "Diagnose this host")}
                </Button>
              ) : null
            }
          />

          {/* Signature Hero Banner: LayerFS × Penguin */}
          <section className="lf-hero">
            <div className="lf-hero-top">
              <div className="lf-hero-heading">
                <h1 className="lf-hero-lockup">
                  <LayerfsMark size={28} />
                  <span className="lf-word">
                    <span>Layer</span>
                    <span className="lf-fs">FS</span>
                  </span>
                  <span className="lf-times">×</span>
                  <PenguinMark size={26} />
                  <span className="lf-penguin-word">Penguin</span>
                </h1>
              </div>

              <div className="lf-hero-status">
                {overviewError || overview?.error ? (
                  <span className="lf-alert" data-tone="danger">
                    <span className="lf-dot lf-dot-danger" />
                    <span className="lf-truncate">
                      {overviewError || overview?.error?.message}
                    </span>
                  </span>
                ) : doctorIssues.length > 0 ? (
                  <>
                    <button
                      type="button"
                      className="lf-alert"
                      data-tone="warning"
                      onClick={() => setSettingsOpen(true)}
                    >
                      <span className="lf-dot lf-dot-warning" />
                      <span className="lf-truncate">
                        {doctorIssues[0]!.machine || doctorIssues[0]!.store || doctorIssues[0]!.id}:{" "}
                        {doctorIssues[0]!.message}
                      </span>
                    </button>
                    {doctorIssues.length > 1 && (
                      <span className="lf-muted">+{doctorIssues.length - 1}</span>
                    )}
                  </>
                ) : (
                  <span className="lf-muted">
                    {tr(
                      `一切正常 · ${overview?.version ? `v${overview.version.version}` : ""} · ${formatAgo(overview?.checkedAt ? Date.parse(overview.checkedAt) : null, true)}检查`,
                      `Nothing needs your attention · ${overview?.version ? `v${overview.version.version}` : ""} · Checked ${formatAgo(overview?.checkedAt ? Date.parse(overview.checkedAt) : null, false)}`,
                    )}
                  </span>
                )}
              </div>

              <div className="lf-hero-tools" role="group">
                <button type="button" onClick={() => setLogsOpen(true)}>
                  {tr("日志", "Logs")}
                </button>
                <span className="lf-tool-sep" />
                <button type="button" onClick={() => setSettingsOpen(true)}>
                  {tr("设置", "Settings")}
                </button>
                <span className="lf-tool-sep" />
                <button
                  type="button"
                  onClick={() => void loadOverview()}
                  aria-label={tr("刷新", "Refresh")}
                  title={tr("刷新", "Refresh")}
                >
                  <svg
                    width="14"
                    height="14"
                    viewBox="0 0 16 16"
                    aria-hidden="true"
                    className={overviewLoading ? "lf-spin" : undefined}
                  >
                    <path
                      d="M13 8a5 5 0 1 1-1.4-3.5M13 2.5v3h-3"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              </div>
            </div>
          </section>

          <div ref={homePanelRef} className="lf-panel-stage">
            {route.tab === "projects" && (
              <div className="lf-table-wrap">
                {filteredProjects.length > 0 ? (
                  <div className="lf-table lf-table-projects-6">
                    <div className="lf-trow lf-thead">
                      <span>{tr("项目", "Project")}</span>
                      <span>{tr("位置", "Where")}</span>
                      <span>{tr("活动", "Activity")}</span>
                      <span>{tr("更新时间", "Updated")}</span>
                      <span>{tr("历史", "History")}</span>
                      <span>{tr("体积", "Size")}</span>
                    </div>
                    <div className="lf-tgroup">
                      {filteredProjects.map((p) => (
                        <div
                          key={p.project}
                          role="button"
                          tabIndex={0}
                          className="lf-trow lf-trow-hover"
                          onClick={() => openProject(p.project, "history")}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openProject(p.project, "history");
                            }
                          }}
                        >
                          <div className="lf-proj-id">
                            <LayerfsMark size={20} />
                            <div className="lf-col">
                              <div className="lf-name-line">
                                <span className="lf-proj-name">{p.name}</span>
                                {p.workspaceCount > 0 && (
                                  <Pill tone="success">
                                    {p.workspaceCount}{" "}
                                    {p.workspaceCount === 1 ? "Workspace" : "Workspaces"}
                                  </Pill>
                                )}
                              </div>
                              <span className="lf-sub lf-truncate">
                                {p.latestMessage || tr("点击查看提交树", "Open commit tree")}{" "}
                                <span className="lf-muted">{p.latestBranch}</span>
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            className="lf-where-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              openStore(p.store);
                            }}
                          >
                            <StoreGlyph />
                            <span>{p.store}</span>
                          </button>
                          <span className="lf-muted lf-num">
                            {p.sessionCount > 0
                              ? tr(`${p.sessionCount} 会话`, `${p.sessionCount} ${p.sessionCount === 1 ? "session" : "sessions"}`)
                              : tr("无会话", "No sessions")}
                          </span>
                          <span className="lf-num">{formatAgo(p.latestAt, zh)}</span>
                          <span className="lf-num">
                            {p.commitCount}{" "}
                            {tr("提交", p.commitCount === 1 ? "commit" : "commits")}
                          </span>
                          <span className="lf-num">{formatBytes(p.size)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <EmptyState
                    title={tr("没有匹配的 LayerFS 项目", "No matching LayerFS projects")}
                    action={
                      <Button onClick={() => setSettingsOpen(true)}>
                        {tr("打开设置", "Open Settings")}
                      </Button>
                    }
                  />
                )}
              </div>
            )}

            {route.tab === "stores" && (
              <div className="lf-table-wrap">
                <div className="lf-table lf-table-stores">
                  <div className="lf-trow lf-thead">
                    <span>{tr("名称", "Name")}</span>
                    <span>{tr("项目数", "Projects")}</span>
                    <span>{tr("所在机器", "Machine")}</span>
                    <span>{tr("体积", "Size")}</span>
                    <span>{tr("详情", "Details")}</span>
                  </div>
                  <div className="lf-tgroup">
                    {filteredStores.map((s) => (
                      <div
                        key={s.store}
                        role="button"
                        tabIndex={0}
                        className="lf-trow lf-trow-hover"
                        onClick={() => openStore(s.store)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openStore(s.store);
                          }
                        }}
                      >
                        <div className="lf-where-cell">
                          <StoreGlyph engine={s.engine} />
                          <span className="lf-proj-name">{s.store}</span>
                        </div>
                        <span className="lf-num">{s.projects.length}</span>
                        <div className="lf-where-cell lf-muted">
                          <PlatformIcon platform={s.machine === "docker" ? "docker" : "host"} machine={s.machine} />
                          <span>{s.machine}</span>
                        </div>
                        <span className="lf-num">{formatBytes(s.allocatedBytes)}</span>
                        <span className="lf-muted lf-truncate">
                          {s.stats?.dedupe
                            ? `${Number(s.stats.dedupe).toFixed(1)}× dedupe`
                            : s.engine}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {route.tab === "machines" && (
              <div className="lf-table-wrap">
                <div className="lf-table lf-table-machines">
                  <div className="lf-trow lf-thead">
                    <span>{tr("机器", "Machine")}</span>
                    <span>{tr("状态", "State")}</span>
                    <span>{tr("内存", "Memory")}</span>
                    <span>{tr("磁盘", "Disk")}</span>
                    <span>{tr("承载", "Holds")}</span>
                  </div>
                  <div className="lf-tgroup">
                    {(overview?.machines ?? []).map((m) => {
                      const memPct =
                        m.stats?.memory_used_bytes && m.stats?.memory_total_bytes
                          ? Math.round(
                              (m.stats.memory_used_bytes / m.stats.memory_total_bytes) * 100,
                            )
                          : null;
                      const diskTotal = m.stats?.disk_total_bytes ?? 0;
                      const diskUsedPct =
                        m.stats?.disk_free_bytes != null && diskTotal > 0
                          ? Math.round(((diskTotal - m.stats.disk_free_bytes) / diskTotal) * 100)
                          : null;
                      const layerfsDiskPct =
                        m.stats?.space?.layerfs_bytes && diskTotal > 0
                          ? Math.max(2, Math.round((m.stats.space.layerfs_bytes / diskTotal) * 100))
                          : 0;
                      return (
                        <div key={m.machine} className="lf-trow lf-trow-hover">
                          <div className="lf-proj-id">
                            <PlatformIcon platform={m.platform} machine={m.machine} />
                            <div className="lf-col">
                              <span className="lf-proj-name">{m.machine}</span>
                              <span className="lf-sub">
                                {m.platform === "host"
                                  ? "Host · Host processes"
                                  : m.platform === "docker"
                                    ? "Docker · Linux namespaces"
                                    : m.platform}
                              </span>
                            </div>
                          </div>
                          <div className="lf-state-chip">
                            <span
                              className={`lf-dot ${m.running ? "lf-dot-success" : "lf-dot-idle"}`}
                            />
                            <span className={m.running ? "lf-state-ok" : "lf-muted"}>
                              {m.running ? tr("运行中", "Running") : tr("已停止", "Stopped")}
                            </span>
                          </div>
                          <div className="lf-meter-cell">
                            {memPct !== null ? (
                              <>
                                <div className="lf-meter">
                                  <div
                                    className={`lf-meter-fill${memPct >= 75 ? " lf-meter-high" : ""}`}
                                    style={{ width: `${memPct}%` }}
                                  />
                                </div>
                                <span className="lf-sub lf-num">
                                  {memPct}% of {formatBytes(m.stats?.memory_total_bytes)}
                                </span>
                              </>
                            ) : (
                              <span className="lf-sub">{m.reason || "—"}</span>
                            )}
                          </div>
                          <div className="lf-meter-cell">
                            {diskUsedPct !== null ? (
                              <>
                                <div className="lf-meter">
                                  <div
                                    className="lf-meter-fill lf-meter-used"
                                    style={{ width: `${diskUsedPct}%` }}
                                  />
                                  <div
                                    className="lf-meter-fill lf-meter-lfs"
                                    style={{ width: `${layerfsDiskPct}%` }}
                                  />
                                </div>
                                <span className="lf-sub lf-num">
                                  {formatBytes(m.stats?.space?.layerfs_bytes)} LayerFS ·{" "}
                                  {formatBytes(m.stats?.disk_free_bytes)} free
                                </span>
                              </>
                            ) : (
                              <span className="lf-sub">—</span>
                            )}
                          </div>
                          <div className="lf-col">
                            <span className="lf-num">
                              {m.holdsStores} {m.holdsStores === 1 ? "Store" : "Stores"}
                            </span>
                            <span className="lf-sub lf-num">
                              {(m.holdsSandboxes ?? 0) > 0
                                ? `${m.holdsSandboxes} ${m.holdsSandboxes === 1 ? "Sandbox" : "Sandboxes"}`
                                : "No Sandboxes"}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ROUTE 2: STORE DETAIL */}
      {route.kind === "store" && (
        <div className="lf-page">
          {(() => {
            const store = overview?.stores.find((s) => s.store === route.store);
            const storeProjects = (overview?.projects ?? []).filter(
              (p) => p.store === route.store,
            );
            return (
              <>
                <div className="lf-store-header">
                  <div className="lf-where-cell">
                    <StoreGlyph engine={store?.engine} />
                    <h2 className="lf-store-title">{route.store}</h2>
                    {store && <Pill tone="neutral">{store.engine}</Pill>}
                    {store && <Pill tone="info">{store.machine}</Pill>}
                  </div>
                  <div className="lf-muted lf-num">
                    {formatBytes(store?.allocatedBytes)}
                    {store?.stats?.dedupe
                      ? ` · ${Number(store.stats.dedupe).toFixed(1)}× dedupe · ${Number(store.stats.compression ?? 1).toFixed(2)}× compression`
                      : ""}
                  </div>
                </div>

                <div className="lf-table-wrap">
                  <div className="lf-table lf-table-projects-6">
                    <div className="lf-trow lf-thead">
                      <span>{tr("项目", "Project")}</span>
                      <span>{tr("位置", "Where")}</span>
                      <span>{tr("活动", "Activity")}</span>
                      <span>{tr("更新时间", "Updated")}</span>
                      <span>{tr("历史", "History")}</span>
                      <span>{tr("体积", "Size")}</span>
                    </div>
                    <div className="lf-tgroup">
                      {storeProjects.map((p) => (
                        <div
                          key={p.project}
                          role="button"
                          tabIndex={0}
                          className="lf-trow lf-trow-hover"
                          onClick={() => openProject(p.project, "history")}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              openProject(p.project, "history");
                            }
                          }}
                        >
                          <div className="lf-proj-id">
                            <LayerfsMark size={20} />
                            <div className="lf-col">
                              <span className="lf-proj-name">{p.name}</span>
                              <span className="lf-sub lf-truncate">
                                {p.latestMessage || p.latestBranch}
                              </span>
                            </div>
                          </div>
                          <span className="lf-muted">{p.store}</span>
                          <span className="lf-muted">{p.branchCount} branches</span>
                          <span className="lf-num">{formatAgo(p.latestAt, zh)}</span>
                          <span className="lf-num">{p.commitCount} commits</span>
                          <span className="lf-num">{formatBytes(p.size)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {/* ROUTE 3: PROJECT VIEW (Exact project-overview.png + project-history.png + conversation-stats.png) */}
      {route.kind === "project" && activeProject && (
        <div className="lf-page lf-project-page">
          <TabBar
            label={tr("项目视图", "Project views")}
            active={route.tab}
            onSelect={(k) =>
              replaceRoute({ kind: "project", project: activeProject, tab: k as ProjectTab })
            }
            tabs={[
              { key: "files", label: tr("文件", "Files") },
              { key: "history", label: tr("提交树", "History") },
              { key: "workspaces", label: "Workspaces" },
              { key: "stats", label: tr("统计", "Stats") },
            ]}
            actions={
              <div className="lf-proj-meta-bar">
                <button
                  type="button"
                  className="lf-meta-chip"
                  onClick={() => openStore(currentProjectSummary?.store || "")}
                >
                  <StoreGlyph engine={currentProjectStore?.engine} />
                  <span>{currentProjectSummary?.store || ""}</span>
                </button>
                <span className="lf-muted lf-num">
                  · {formatBytes(currentProjectSummary?.size)} ·{" "}
                  {(history && history.project === activeProject
                    ? Object.values(history.pages).reduce(
                        (ids, p) => {
                          for (const c of p?.items ?? []) ids.add(c.id);
                          return ids;
                        },
                        new Set<string>(),
                      ).size
                    : currentProjectSummary?.commitCount) ?? 0}{" "}
                  {tr("提交", "commits")}
                </span>
                <Button
                  size="sm"
                  onClick={() => {
                    setSessionBranch(currentProjectSummary?.latestBranch || "main");
                    setSessionModalOpen(true);
                  }}
                >
                  {tr("+ 新建对话", "+ New session")}
                </Button>
              </div>
            }
          />

          <div ref={projPanelRef} className="lf-project-stage">
            {route.tab === "history" && (
              <ProjectHistoryView
                key={activeProject}
                project={activeProject}
                history={history && history.project === activeProject ? history : null}
                loading={historyLoading || (history !== null && history.project !== activeProject)}
                error={historyError}
                zh={zh}
                onRefresh={() => {
                  void loadOverview();
                  void loadHistory(activeProject, { keepExisting: true });
                }}
                onFork={handleFork}
                onOpenFile={(br, targetPath, at) => {
                  setFilesBranch(br);
                  setFilesAt(at);
                  if (targetPath === "/" || targetPath.endsWith("/")) {
                    setFilesDir(targetPath);
                    setSelectedFile(null);
                  } else {
                    const dir = targetPath.split("/").slice(0, -1).join("/") || "/";
                    setFilesDir(dir);
                    void loadFile(activeProject, br, targetPath, at);
                  }
                  replaceRoute({ kind: "project", project: activeProject, tab: "files" });
                }}
              />
            )}

            {route.tab === "files" && (
              <div className="lf-files-layout">
                <aside className="lf-files-sidebar">
                  <div className="lf-files-branch-bar">
                    <select
                      className="lf-branch-select"
                      value={filesBranch}
                      onChange={(e) => {
                        setFilesBranch(e.target.value);
                        setFilesAt(undefined);
                        setFilesDir("/");
                        setSelectedFile(null);
                      }}
                    >
                      {(history?.branches ?? [{ name: "main" }]).map((b) => (
                        <option key={b.name} value={b.name}>
                          ⑂ {b.name}
                        </option>
                      ))}
                    </select>
                    {filesDir !== "/" && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => {
                          const parent = filesDir.split("/").slice(0, -1).join("/") || "/";
                          setFilesDir(parent);
                        }}
                      >
                        ..
                      </Button>
                    )}
                  </div>
                  <div className="lf-files-saved-meta lf-mono">
                    {tr("快照 ", "Saved ")}
                    {(
                      filesAt ||
                      history?.branches.find((b) => b.name === filesBranch)?.head ||
                      "—"
                    ).slice(0, 12)}
                  </div>
                  <div className="lf-search-pill lf-files-search">
                    <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
                      <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                      <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    </svg>
                    <input
                      type="search"
                      placeholder={tr("在已打开目录中查找", "Find in opened folders")}
                      value={filesFilter}
                      onChange={(e) => setFilesFilter(e.target.value)}
                    />
                  </div>
                  {filesLoading ? (
                    <div className="lf-pad-sm">
                      <Spinner size="sm" label={tr("加载目录…", "Loading…")} />
                    </div>
                  ) : (
                    <ul className="lf-files-tree">
                      {visibleFileEntries.map((entry) => {
                        const base = entry.path.split("/").pop() || entry.path;
                        const isDir = entry.type === "dir";
                        return (
                          <li key={entry.path}>
                            <button
                              type="button"
                              className="lf-file-row"
                              data-active={selectedFile === entry.path ? "" : undefined}
                              onClick={() => {
                                if (isDir) setFilesDir(entry.path);
                                else void loadFile(activeProject, filesBranch, entry.path, filesAt);
                              }}
                            >
                              <span className="lf-file-kind">{isDir ? "▸" : " "}</span>
                              <span className="lf-truncate">{base}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </aside>

                <div className="lf-files-main">
                  {selectedFile ? (
                    <>
                      <div className="lf-files-top-strip">
                        <span className="lf-open-file-tab">
                          <span>{selectedFile.split("/").pop()}</span>
                          <button
                            type="button"
                            onClick={() => setSelectedFile(null)}
                            aria-label={tr("关闭文件", "Close file")}
                          >
                            ×
                          </button>
                        </span>
                        <div className="lf-file-subtabs">
                          <button
                            type="button"
                            data-active={fileSubTab === "code" ? "" : undefined}
                            onClick={() => setFileSubTab("code")}
                          >
                            {tr("代码", "Code")}
                          </button>
                          <button
                            type="button"
                            data-active={fileSubTab === "history" ? "" : undefined}
                            onClick={() => setFileSubTab("history")}
                          >
                            {tr("历史", "History")}
                          </button>
                        </div>
                      </div>

                      {fileSubTab === "code" ? (
                        <div className="lf-code-card">
                          <div className="lf-viewer-head">
                            <span className="lf-mono lf-muted">{selectedFile}</span>
                            <button
                              type="button"
                              className="lf-copy-btn"
                              onClick={() => {
                                if (fileContent?.text) {
                                  void navigator.clipboard.writeText(fileContent.text);
                                  setCodeCopied(true);
                                  setTimeout(() => setCodeCopied(false), 1400);
                                }
                              }}
                            >
                              {codeCopied ? tr("已复制", "Copied") : tr("复制", "Copy")}
                            </button>
                          </div>
                          {fileContent === null ? (
                            <div className="lf-center-state">
                              <Spinner label={tr("读取文件…", "Reading file…")} />
                            </div>
                          ) : fileContent.binary ? (
                            <EmptyState dashed title={tr("二进制文件", "Binary file")} />
                          ) : (
                            <div className="lf-code-scroll">
                              {(fileContent.text ?? "").split("\n").map((line, idx) => (
                                <div key={idx} className="lf-code-line">
                                  <span className="lf-code-ln lf-num">{idx + 1}</span>
                                  <span className="lf-code-tx">{line}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="lf-code-card lf-pad-sm">
                          {fileHistory.length > 0 ? (
                            <div className="lf-table lf-table-logs">
                              <div className="lf-trow lf-thead">
                                <span>Commit</span>
                                <span>{tr("变更", "Change")}</span>
                                <span>{tr("说明", "Message")}</span>
                                <span />
                              </div>
                              <div className="lf-tgroup">
                                {fileHistory.map((fh) => (
                                  <div key={fh.commit} className="lf-trow">
                                    <span className="lf-mono">{fh.commit.slice(0, 12)}</span>
                                    <Pill tone="neutral">{fh.change || "modified"}</Pill>
                                    <span className="lf-truncate">{fh.message || "—"}</span>
                                    <Button
                                      size="xs"
                                      variant="ghost"
                                      onClick={() =>
                                        void loadFile(activeProject, filesBranch, selectedFile, fh.commit)
                                      }
                                    >
                                      {tr("查看", "View")}
                                    </Button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <EmptyState dashed title={tr("暂无该文件的提交记录", "No file history")} />
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="lf-center-state">
                      <EmptyState
                        title={tr("选择左侧文件预览源码", "Pick a file on the left to inspect")}
                        description={tr(
                          "直接通过 layerfs file 读取提交快照，无需宿主机挂载。",
                          "Read directly from LayerFS commits with zero host mount required.",
                        )}
                      />
                    </div>
                  )}
                </div>
              </div>
            )}

            {route.tab === "workspaces" && (
              <div className="lf-ws-layout">
                <aside className="lf-ws-list">
                  <div className="lf-ws-head">
                    <span>
                      Workspaces{" "}
                      <span className="lf-muted lf-num">
                        {overview?.workspaces.filter((w) => w.project === activeProject).length ?? 0}
                      </span>
                    </span>
                  </div>
                  {(overview?.workspaces ?? []).filter((w) => w.project === activeProject).length >
                  0 ? (
                    (overview?.workspaces ?? [])
                      .filter((w) => w.project === activeProject)
                      .map((w, i) => (
                        <div key={w.workspace ?? i} className="lf-ws-item">
                          <span className="lf-proj-name lf-mono">{w.workspace || w.sandbox}</span>
                          <span className="lf-sub">
                            ⑂ {w.branch} · {w.caller || "—"}
                          </span>
                        </div>
                      ))
                  ) : (
                    <div className="lf-pad-sm">
                      <EmptyState
                        dashed
                        title={tr("当前没有挂载中的 Workspace", "No mounted workspaces")}
                      />
                    </div>
                  )}
                </aside>
                <div className="lf-ws-detail">
                  <div className="lf-viewer-head">
                    <span>{tr("该项目最近调用日志", "Recent project call log")}</span>
                  </div>
                  <div className="lf-table lf-table-logs lf-pad-sm">
                    <div className="lf-trow lf-thead">
                      <span>{tr("操作", "Call")}</span>
                      <span>Caller</span>
                      <span>{tr("结果", "Outcome")}</span>
                      <span>{tr("时间", "Time")}</span>
                    </div>
                    <div className="lf-tgroup">
                      {(overview?.calls ?? [])
                        .filter((c) => !c.project || c.project === activeProject)
                        .slice(0, 20)
                        .map((c, i) => (
                          <div key={`${c.logged_at}-${i}`} className="lf-trow">
                            <span className="lf-mono">{c.call}</span>
                            <span className="lf-mono lf-muted lf-truncate">{c.caller || "—"}</span>
                            <Pill tone={c.outcome === "ok" ? "success" : "danger"}>{c.outcome}</Pill>
                            <span className="lf-num lf-muted">{c.logged_at}</span>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {route.tab === "stats" && (
              <div className="lf-stats-scroll">
                <ProjectStatsView
                  key={activeProject}
                  project={currentProjectSummary}
                  store={currentProjectStore}
                  history={history && history.project === activeProject ? history : null}
                  zh={zh}
                  onRecount={() => {
                    void loadOverview();
                    void loadHistory(activeProject, { keepExisting: true });
                  }}
                  onOpenStore={openStore}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Jump to ⌘K Modal */}
      {jumpOpen && (
        <div
          className="lf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setJumpOpen(false);
          }}
        >
          <div className="lf-modal lf-jump-modal" role="dialog" aria-modal="true">
            <div className="lf-jump-input-row">
              <svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M10.5 10.5L13.5 13.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
              </svg>
              <input
                autoFocus
                type="search"
                placeholder={tr("跳转到项目、Store 或机器…", "Jump to project, Store, or machine…")}
                value={jumpQuery}
                onChange={(e) => {
                  setJumpQuery(e.target.value);
                  setJumpCursor(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setJumpCursor((c) => Math.min(jumpItems.length - 1, c + 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setJumpCursor((c) => Math.max(0, c - 1));
                  } else if (e.key === "Enter" && jumpItems[jumpCursor]) {
                    e.preventDefault();
                    jumpItems[jumpCursor]!.run();
                    setJumpOpen(false);
                  }
                }}
              />
            </div>
            <div className="lf-jump-list">
              {jumpItems.map((item, idx) => (
                <button
                  key={`${item.kind}-${item.title}`}
                  type="button"
                  className="lf-jump-row"
                  data-active={idx === jumpCursor ? "" : undefined}
                  onMouseEnter={() => setJumpCursor(idx)}
                  onClick={() => {
                    item.run();
                    setJumpOpen(false);
                  }}
                >
                  <Pill tone="neutral">{item.kind}</Pill>
                  <span className="lf-proj-name">{item.title}</span>
                  <span className="lf-muted lf-truncate lf-ml-auto">{item.subtitle}</span>
                </button>
              ))}
              {jumpItems.length === 0 && (
                <div className="lf-pad-sm lf-muted">{tr("无匹配结果", "No matches")}</div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* New Store Modal */}
      {newStoreOpen && (
        <div
          className="lf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setNewStoreOpen(false);
          }}
        >
          <div className="lf-modal" role="dialog" aria-modal="true">
            <div className="lf-modal-head">
              <h3 className="lf-modal-title">{tr("新建 SQLite Store", "New SQLite Store")}</h3>
              <button type="button" className="lf-icon-btn" onClick={() => setNewStoreOpen(false)}>
                ×
              </button>
            </div>
            <div className="lf-modal-body lf-settings-body">
              <Input
                size="sm"
                label={tr("Store 名称", "Store name")}
                placeholder="e.g. lab"
                value={newStoreName}
                onChange={(e) => setNewStoreName(e.target.value)}
              />
              <label className="lf-col">
                <span className="lf-sub">{tr("所在机器", "Machine")}</span>
                <select
                  className="lf-branch-select"
                  value={newStoreMachine}
                  onChange={(e) => setNewStoreMachine(e.target.value)}
                >
                  {(overview?.machines ?? [{ machine: "macos-host" }]).map((m) => (
                    <option key={m.machine} value={m.machine}>
                      {m.machine}
                    </option>
                  ))}
                </select>
              </label>
              {newStoreErr && <span className="lf-err-inline">{newStoreErr}</span>}
              <div className="lf-inspector-actions">
                <Button
                  size="sm"
                  variant="primary"
                  loading={newStoreBusy}
                  disabled={!newStoreName.trim()}
                  onClick={() => void handleCreateStore()}
                >
                  {tr("创建", "Create")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setNewStoreOpen(false)}>
                  {tr("取消", "Cancel")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Session Modal */}
      {sessionModalOpen && activeProject && (
        <div
          className="lf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSessionModalOpen(false);
          }}
        >
          <div className="lf-modal" role="dialog" aria-modal="true">
            <div className="lf-modal-head">
              <h3 className="lf-modal-title">
                {tr("在分支上新建 Agent 对话", "New Session on Branch")}
              </h3>
              <button
                type="button"
                className="lf-icon-btn"
                onClick={() => setSessionModalOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="lf-modal-body lf-settings-body">
              <div className="lf-muted lf-mono">{activeProject}</div>
              <label className="lf-col">
                <span className="lf-sub">{tr("绑定分支", "Branch")}</span>
                <select
                  className="lf-branch-select"
                  value={sessionBranch}
                  onChange={(e) => setSessionBranch(e.target.value)}
                >
                  {(history?.branches ?? [{ name: "main" }]).map((b) => (
                    <option key={b.name} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <Input
                size="sm"
                label={tr("初始任务说明（可选）", "Initial task prompt (optional)")}
                placeholder={tr("例如：检查这个分支上的改动并跑单测", "e.g. Inspect changes and run tests")}
                value={sessionPrompt}
                onChange={(e) => setSessionPrompt(e.target.value)}
              />
              <div className="lf-inspector-actions">
                <Button
                  size="sm"
                  variant="primary"
                  loading={sessionBusy}
                  onClick={() => void handleCreateSession()}
                >
                  {tr("创建并打开对话", "Create & Open Chat")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSessionModalOpen(false)}>
                  {tr("取消", "Cancel")}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Global Logs Modal */}
      {logsOpen && (
        <div
          className="lf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setLogsOpen(false);
          }}
        >
          <div className="lf-modal lf-modal-wide" role="dialog" aria-modal="true">
            <div className="lf-modal-head">
              <h3 className="lf-modal-title">{tr("LayerFS 调用日志", "LayerFS Call Logs")}</h3>
              <button type="button" className="lf-icon-btn" onClick={() => setLogsOpen(false)}>
                ×
              </button>
            </div>
            <div className="lf-modal-body">
              <div className="lf-table lf-table-logs">
                <div className="lf-trow lf-thead">
                  <span>{tr("操作", "Call")}</span>
                  <span>Caller</span>
                  <span>{tr("项目", "Project")}</span>
                  <span>{tr("结果", "Outcome")}</span>
                </div>
                <div className="lf-tgroup">
                  {(overview?.calls ?? []).map((c, i) => (
                    <div key={`${c.logged_at}-${i}`} className="lf-trow">
                      <span className="lf-mono">{c.call}</span>
                      <span className="lf-mono lf-muted lf-truncate">{c.caller || "—"}</span>
                      <span className="lf-mono lf-muted lf-truncate">{c.project || "—"}</span>
                      <Pill tone={c.outcome === "ok" ? "success" : "danger"}>{c.outcome}</Pill>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Runtime & Doctor Settings Modal */}
      {settingsOpen && (
        <div
          className="lf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSettingsOpen(false);
          }}
        >
          <div className="lf-modal" role="dialog" aria-modal="true">
            <div className="lf-modal-head">
              <h3 className="lf-modal-title">{tr("运行时与体检设置", "Runtime & Doctor")}</h3>
              <button
                type="button"
                className="lf-icon-btn"
                onClick={() => setSettingsOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="lf-modal-body lf-settings-body">
              <div className="lf-settings-row">
                <Input
                  size="sm"
                  label={tr("LayerFS 可执行文件路径", "LayerFS binary path")}
                  value={runtimeInput}
                  onChange={(e) => setRuntimeInput(e.target.value)}
                />
                <Button
                  size="sm"
                  variant="primary"
                  loading={runtimeSaving}
                  onClick={() => void handleSaveRuntime()}
                >
                  {tr("保存并检测", "Save & Check")}
                </Button>
              </div>
              <div className="lf-muted lf-mono">
                {tr("当前路径：", "Resolved: ")}
                {overview?.binary || "—"}
              </div>
              <div>
                <h4>{tr("Doctor 体检项", "Home Doctor")}</h4>
                {doctorIssues.length === 0 ? (
                  <Pill tone="success">{tr("所有检查项通过", "All checks passed")}</Pill>
                ) : (
                  <ul className="lf-doctor-list">
                    {doctorIssues.map((d, i) => (
                      <li key={i} className="lf-doctor-item">
                        <Pill tone="danger">{d.status}</Pill>
                        <div className="lf-col">
                          <span className="lf-mono">{d.id || d.machine || d.store}</span>
                          <span className="lf-sub">{d.message}</span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
