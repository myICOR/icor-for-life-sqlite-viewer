# Changelog

All notable changes to ICOR SQLite Viewer. Versions follow [Semantic Versioning](https://semver.org/).

## [2.0.3] - 2026-12-14

- Choose which dashboards may cache results. Saved results are used only when the dashboard definition matches. Existing cache files stay in place.

## [2.0.2] - 2026-12-08

- Requires Obsidian 1.8.7 or newer, like the rest of ICOR for Life (on an older Obsidian, 2.0.1 stays installed); the directory's CSS scan then has nothing to report

## [2.0.1] - 2026-12-08

- ICOR kit 1.15.0: clean for the directory's source and CSS scan (Obsidian's createEl, no unnecessary type assertions, no text-decoration-color, clip-path, column-gap or :has in the settings look); nothing behaves differently
- The build makes main.js from the repository's own files (the ICOR kit lives in src/icor-kit.js), so the directory's build check passes
- A release is main.js, manifest.json and styles.css only: sql.js was always inside main.js, and the plugin no longer reads a sql-wasm.wasm from its folder
- The sqlite3 path setting is checked by running the tool with --version instead of reading the disk; a path where no sqlite3 answers is not saved
- Its own styles use no all, no important flag and no :has; nothing looks different

## [2.0.0] - 2026-12-08

- **The ICOR for Life 3.0 launch version.** SQLite Viewer is rebuilt for the ICOR kit and the INKLINERL design, and works with inline objects in every note and the Context sidebar across the suite. Nothing in your notes, settings or data changes.

## [1.0.1] - 2026-11-30

### Changed
- The README has a section on the ICOR for Life suite: what each plugin does, where to get it, and that they work best together.

## [1.0.0] - 2026-11-30

The first public release under the PolyForm Shield License 1.0.0 (see `LICENSE`).

ICOR SQLite Viewer opens the SQLite databases inside your vault, read-only: browse tables, run your own queries, and see dashboards drawn from your data on every device. Part of the ICOR for Life suite.

Versions before 1.0.0 were published under earlier licences and stay under them: the MIT License from 0.6.0, and the ICOR for Life Source-Available License (Code) v1.0 before that. Their history is not part of this repository.

### Thanks

Fixes and features contributed from outside before 1.0.0 are part of this release and keep their MIT notice in `NOTICE-mit.md`:

- Matt Zymet (@zymetm): two fixes (#3, #5).
