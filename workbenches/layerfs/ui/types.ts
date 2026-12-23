export interface LayerfsVersion {
  version: string;
  commit: string;
  dirty: boolean;
  features: string[];
}

export interface MachineStats {
  cpus?: number;
  memory_used_bytes?: number;
  memory_total_bytes?: number;
  disk_free_bytes?: number;
  disk_total_bytes?: number;
  space?: {
    layerfs_bytes?: number;
  };
}

export interface MachineItem {
  machine: string;
  platform: string;
  state?: string;
  reason?: string;
  fix?: string;
  running: boolean;
  holdsStores: number;
  holdsSandboxes?: number;
  stats: MachineStats | null;
}

export interface StoreStats {
  size?: number;
  logical_bytes?: number;
  canonical_bytes?: number;
  stored_bytes?: number;
  metadata_bytes?: number;
  file_bytes?: number;
  reusable_bytes?: number;
  dedupe?: string | number | null;
  compression?: string | number | null;
}

export interface StoreItem {
  store: string;
  engine: string;
  machine: string;
  state?: string;
  projects: string[];
  allocatedBytes: number | null;
  stats?: StoreStats | null;
}

export interface ProjectSummary {
  project: string;
  store: string;
  name: string;
  branchCount: number;
  commitCount: number;
  workspaceCount: number;
  sessionCount: number;
  size: number | null;
  fileCount: number | null;
  latestBranch: string;
  latestMessage: string | null;
  latestCaller: string | null;
  latestAt: number | null;
}

export interface SandboxItem {
  sandbox: string;
  stores: string[];
  allocatedBytes: number | null;
}

export interface WorkspaceItem {
  workspace?: string;
  project?: string;
  branch?: string;
  sandbox?: string;
  caller?: string;
}

export interface CallItem {
  call: string;
  outcome: string;
  logged_at: string;
  caller?: string;
  project?: string;
}

export interface DoctorCheck {
  machine?: string;
  store?: string;
  sandbox?: string;
  id?: string;
  status: string;
  check: string;
  message: string;
  fix?: string;
}

export interface DoctorPayload {
  id?: string;
  machines?: DoctorCheck[];
  stores?: DoctorCheck[];
  sandboxes?: DoctorCheck[];
}

export interface OverviewPayload {
  available: boolean;
  binary: string;
  checkedAt: string;
  version?: LayerfsVersion;
  error?: { error: string; message: string; fix?: string };
  machines: MachineItem[];
  stores: StoreItem[];
  projects: ProjectSummary[];
  sandboxes: SandboxItem[];
  workspaces: WorkspaceItem[];
  calls: CallItem[];
  doctor: DoctorPayload | null;
}

export interface HistoryBranch {
  name: string;
  head: string | null;
  forkedFrom: string | null;
  base: string | null;
}

export interface CommitInfo {
  id: string;
  branch: string;
  message: string | null;
  caller: string | null;
  parent: string | null;
  merged: string | null;
  base: string | null;
  sourceCommit: string | null;
  sourceBranch: string | null;
  kind: string | null;
  at: number | null;
  size: number | null;
  newCanonicalBytes?: number | null;
  newStoredBytes?: number | null;
  newMetadataBytes?: number | null;
}

export interface HistoryPage {
  items: CommitInfo[];
  next: string | null;
  head: string | null;
}

export interface HistoryPayload {
  project: string;
  branches: HistoryBranch[];
  pages: Record<string, HistoryPage | undefined>;
}

export interface CommitDetailPayload {
  item: CommitInfo;
  compareBase: string | null;
  changes: Array<{ path: string; kind: string }> | null;
}

export interface DiffHunkLine {
  op: string;
  text: string;
  left_line?: number;
  right_line?: number;
}

export interface DiffFileEntry {
  path: string;
  change?: string;
  hunks?: DiffHunkLine[];
}

export interface DiffPayload {
  project: string;
  ref: string;
  from: string;
  items: DiffFileEntry[];
}

export interface FileEntry {
  path: string;
  type: string;
  size?: number;
}

export interface FileHistoryEntry {
  commit: string;
  change?: string;
  message?: string | null;
}
