# ICOR SQLite Viewer

**Beta.** ICOR for Life 3.0 is in beta: it shows how the ICOR methodology works in Obsidian, and it will change as we learn. An update can bring breaking changes; before a breaking update touches your notes, ICOR for Life tells you what changes, makes a backup and waits for your OK.

**Works best with the ICOR for Life folder.** ICOR SQLite Viewer is part of the ICOR for Life suite, and it is built for the free ICOR for Life folder: the scaffold with the folders, the schema, the templates and the AI instructions the plugins share. Get it at [myicor.com/obsidian](https://myicor.com/obsidian). In a vault without that folder, some features won't find what they expect, and things may not work as this README describes.

**Read the databases in your vault, on any device.**

Open, browse and chart SQLite files that live next to your notes. Read-only.
A multi-gigabyte database answers in milliseconds on the desktop, and your
phone shows the same dashboards.

Made by [myICOR](https://myicor.com). Part of the [ICOR for Life](https://myicor.com/obsidian) suite, and
useful in any vault that keeps SQLite files.

## What it is for

Notes are for knowledge. Millions of rows are not knowledge, they are data,
and data wants a database.

An Apple Health archive, an engagement log, an analytics store: these belong
in your vault because they are yours, but they do not belong in markdown.
This brings the query to the vault instead of dragging the data out of it.

## Getting started

Put a `.db` or `.sqlite` file anywhere in your vault and click it. The viewer
opens.

Nothing is imported, converted or copied. The file stays exactly where you
put it.

## What you can do

**Browse** tables and rows, with sorting and filtering.

**Query** with SQL when browsing is not enough.

**Chart** a result, and keep the chart as a dashboard you can open again.
Start one with **New database dashboard**: in the command palette, or by
right-clicking your databases folder (`11 Databases`) or the dashboards folder.

**On your phone**, open a dashboard directly when the database fits. To share computed results, enable **Save results for other devices** on that dashboard on desktop. The saved results include query text and returned rows. The cache folder can sync with the vault. Leave this off for sensitive information. Turning it off leaves previous copies in place. A dashboard whose query has changed needs a new result.

## What it touches

- **Reads database files in your vault.** Read-only, always. It never writes
  to your databases, and it cannot alter your data.
- **Writes the dashboards you save**, as ordinary files in your vault.
- **On the desktop, starts the `sqlite3` tool once per query** (through
  Node's `child_process`), when your computer has version 3.37.0 or newer: in
  safe mode (`-safe`) and read-only, with your query as one argument and never
  through a shell. Safe mode shuts the tool's own file and command functions.
  The tool is the one on your system, or the one at the path you set under
  Advanced (checked by running it with `--version`); it opens the database by
  its full path on your disk, inside your vault. Without it, or on a phone,
  the built-in engine (sql.js, inside `main.js`) reads the database instead.
- **Reads no other file outside your vault.** The plugin itself opens files
  only through Obsidian. The bundled sql.js carries Node file code of its own
  for running outside a browser; inside Obsidian it never runs.

**It makes no network connection.**

## Good to know

- **Read-only is a design decision, not a limitation to be lifted.** A viewer
  that can write is a viewer that can lose your data.
- **Desktop and mobile**, with the phone reading a cache rather than the whole
  database.
- **Beta.** In daily use in a real vault; rough edges likely. Open an issue.

## Support

What myICOR supports: the plugin as published in a tagged release, on the
current version, installed from that release. Bugs go to this repo's issues,
security reports to the process in `SECURITY.md`.

What the community maintains: anything marked community-maintained, including
community source adapters. We review it before it is merged. We do not support
it, we cannot promise it keeps working, and it can be disabled or removed in
any release.

What is yours: your own changes, your fork, your local patch. Please reproduce
the problem on a clean install of the current release before reporting it.

## Part of the ICOR for Life suite

ICOR SQLite Viewer is one of the plugins of [ICOR for Life](https://myicor.com/obsidian): your life and work in Obsidian as plain markdown, organised by ICOR (Input, Control, Output, Refine). Each plugin works on its own. Together they work best, because they share one structure for your notes, one look and one place for your AI.

- [ICOR Objects](https://github.com/myICOR/icor-for-life-objects): your notes as connected objects, each of the right type in its folder.
- [ICOR Journal](https://github.com/myICOR/icor-for-life-journal): your journal entries as a calm journal you can browse.
- [ICOR Planner](https://community.obsidian.md/plugins/icor-for-life-planner): your week on one board, with tasks, starred email and calendars.
- [ICOR Agents](https://community.obsidian.md/plugins/icor-for-life-chat): a chat panel and bots that work from your vault.
- [ICOR Connect](https://community.obsidian.md/plugins/icor-for-life-connect): your myICOR membership inside your vault.
- [ICOR Canvases](https://community.obsidian.md/plugins/icor-for-life-canvases): ink, nested canvases, and where every note sits on them.
- [ICOR Focus](https://community.obsidian.md/plugins/icor-for-life-focus): a map of where your attention goes.
- [ICOR Outliner](https://community.obsidian.md/plugins/icor-for-life-outliner): lists that behave like an outline.
- [ICOR PDF Annotation](https://community.obsidian.md/plugins/icor-for-life-pdf-annotation): highlights on a PDF as notes in your vault.
- [ICOR Scratchpad](https://community.obsidian.md/plugins/icor-for-life-scratchpad): a floating scratchpad behind a shortcut you pick.
- **ICOR SQLite Viewer** (this plugin): the SQLite databases in your vault, read-only, with dashboards.
- [ICOR Terminal](https://community.obsidian.md/plugins/icor-for-life-terminal): a real terminal inside your vault.
- [ICOR Interface](https://community.obsidian.md/plugins/icor-for-life-interface): the vault's look in one place, drawn by the INKLINE theme.

They are made for the ICOR for Life vault, which sets up the folders, the note types and the AI they share. Get it, and learn the ICOR way, at [myicor.com/obsidian](https://myicor.com/obsidian).

## Licence

Source available, not open source: this plugin is under the [PolyForm Shield License 1.0.0](LICENSE), held by Paperless Movement, S.L. (myICOR).

In plain words:

- **Use it for anything**: privately, at work, in your business, free of charge.
- **Change it** for your own use, and share your changes with the people you help.
- **Don't build a competing product or service on it**: no plugin, app, suite, course or coaching service, free or paid, that does what ICOR for Life or myICOR does. Coaching and setting up ICOR for Life for others is part of the myICOR membership.

Versions released before 0.7.1 stay under the MIT License, as they were published. Releases before 0.6.0 keep the ICOR for Life Source-Available License (Code) v1.0 they were published with.

Changes contributed from outside before 0.7.1 keep their MIT notice; see `NOTICE-mit.md`.

The licence covers the code only. "ICOR", "ICOR for Life", "myICOR" and
"Paperless Movement" are trademarks of Paperless Movement, S.L.; a fork needs
its own plugin id and name. See `TRADEMARK.md`.

Contributions are welcome as pull requests under the same terms as the
project, the PolyForm Shield License 1.0.0, with a DCO sign-off on every
commit. See `CONTRIBUTING.md`.

Bundled third-party components keep their own licences; see
`THIRD-PARTY-NOTICES.md`.
