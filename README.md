# pg-layerfs (`use-layerfs`)

A standalone [PenguinHarness](https://github.com/Prism-Shadow/penguin-harness) plugin that brings [LayerFS](https://github.com/Ephemeral-AI-Lab/layerfs) into Penguin with a 1:1 Workbench dashboard inspired by [`dsh-layerfs`](https://github.com/Ephemeral-AI-Lab/dsh-layerfs) and an Agent Skill.

## Features

- **Home Overview (`Projects` / `Stores` / `Machines`)**: `LayerFS × Penguin` Hero card with live `doctor` status, 6-column project table, SQLite/PostgreSQL store management, machine CPU/RAM/Disk meters, and global `Jump to ⌘K` quick palette.
- **Organic History Commit Tree**: Topological lane-packing tree (`main` trunk with `L1`/`L2` Layer capsules, alternating tilted leaf checkpoints, merge rings, dashed publish/merge arcs, filled vs hollow branch pills), 60fps soft-mask grow-in animation, cursor-centered wheel zoom, 2D drag pan, interactive `Compare with` picking, FLIP-morphing borderless commit inspector, and 2-pane split Diff modal.
- **Files, Workspaces & Stats**: Direct mountless file browser with `Code | History`, active Workspace viewer, and `Stats` dashboard featuring a Sankey deduplication/compression ribbon flow, Store share bar, growth polyline, and per-save delta bar chart.
- **Agent Skill (`skills/layerfs/SKILL.md`)**: Teaches Penguin Agents safe branch isolation, guarded `layerfs file` commits, disposable Sandbox mounts, and explicit `--caller` attribution.

See [`plan.md`](./plan.md) for the full design and milestone roadmap.

## Install into PenguinHarness

### From GitHub

```bash
penguin plugin install https://github.com/Chasen-Liao/pg-layerfs.git
penguin agent plugin add use-layerfs --agent-id default_agent
```

### Local Development (in-place link)

```bash
git clone https://github.com/Chasen-Liao/pg-layerfs.git
cd pg-layerfs
penguin plugin build .
penguin plugin link .
penguin agent plugin add use-layerfs --agent-id default_agent
```

Or run against an isolated test instance (`PENGUIN_HOME=./.data/penguin-plugin penguin server --port 7365`).
