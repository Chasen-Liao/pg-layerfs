---
name: layerfs
description: Develop software projects inside LayerFS using isolated per-task branches, guarded file commits, disposable sandbox workspaces, and explicit caller attribution.
version: 2026.12.23.1
---

# Developing Inside LayerFS

Use the `layerfs` CLI with `--json` and an explicit `--caller <caller>` on every call (except `layerfs --version` and `layerfs help`).

## Caller Convention

Always pass `--caller` explicitly so it overrides any host `LAYERFS_CALLER`:

- Main agent session: `penguin_<sessionId>`
- Subagent or parallel worker: `penguin_<sessionId>_agent_<name>`

## Core Workflow

1. **Inspect available stores and projects**
   ```bash
   layerfs store list --caller <caller> --json
   layerfs project list --caller <caller> --json
   ```
2. **Fork an isolated branch (one writer per branch)**
   ```bash
   layerfs branch fork --caller <caller> <store>/<project> <task-branch> main
   ```
3. **Read and edit directly through `layerfs file` (each write creates a Commit)**
   ```bash
   layerfs file grep --caller <caller> <project> <task-branch> '<pattern>' /src
   layerfs file read --caller <caller> <project> <task-branch> /path/to/file --json
   layerfs file edit --caller <caller> <project> <task-branch> /path/to/file --old-string '<old>' --new-string '<new>' -m '<why>' || exit 1
   layerfs file write --caller <caller> <project> <task-branch> /path/to/new --create -m '<why>' <<'EOF' || exit 1
   <content>
   EOF
   ```
   - Guard overwrites with `--unchanged-since <commit>` (taken from `file read --json`'s `.commit`) or `--create` for new files.
   - Stop immediately on a refused write (`|| exit 1`); never chain writes with `;`.
4. **Build and test in a disposable Sandbox mount**
   ```bash
   layerfs workspace mount --caller <caller> <project> <task-branch> --sandbox <sandbox> --name <task-branch> || exit 1
   layerfs workspace exec --caller <caller> <sandbox>:<task-branch> '<build_and_test_cmd>' --json
   rc=$?
   layerfs workspace unmount --caller <caller> <sandbox>:<task-branch> --discard
   exit $rc
   ```
5. **Merge and verify**
   - Check `layerfs commit diff --caller <caller> <project> <task-branch> --from main`.
   - Ensure `layerfs workspace list --caller <caller> --by <caller>` is empty when done.

## Safety Rules

- Never pass `--force` to `branch publish`, `workspace commit`, `sandbox remove`, or `workspace mount`.
- Never remove a Store, Branch (except your own plumbing branch), or another agent's Workspace.
- On exit code `3` (unknown outcome), read state (`branch get`, `workspace status`, `home log --by <caller>`) before retrying.
