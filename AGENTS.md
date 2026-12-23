## LayerFS
- Project: `ph/pg-layerfs` (SQLite Store `ph` on `macos-host`, imported from `https://github.com/Chasen-Liao/pg-layerfs.git`)
- Sandbox: `pg-work` on `macos-host` (process backend, local image); `git`, `node`, `npm`, `pnpm`, `penguin` on PATH; disk ~330 GiB free
- Dependencies: none (`node_modules/` is unused; `penguin plugin build .` needs no npm/network)
- Build output: rebuilt per mount (`penguin plugin build .` ~1s cold); staleness by content (no freshness step)
- Never committed: `.data/`, `node_modules/`, `.DS_Store`, `*.tgz` (listed in `.gitignore`, included by `/.lww`)
- Runs on this host: export committed tree to `/Users/chasen/Developer/prismshadow/My-Penguin-Plugin/pg-layerfs-run` for local inspection / `penguin plugin link`
- Budgets: 10 CPUs, 16 GiB RAM on `macos-host` (measured 2026-12-24)
- Who decides upgrades, removals, compaction: repository owner (`chasen`)
