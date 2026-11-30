# ICOR SQLite Viewer

**Read the databases in your vault, on any device.**

Open, browse and chart SQLite files that live next to your notes. Read-only.
A multi-gigabyte database answers in milliseconds on the desktop, and your
phone shows the same dashboards.

Made by [myICOR](https://myicor.com). Part of the ICOR for Life suite, and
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

**On your phone**, see the same dashboards from a synced cache, so a database
too large to sync still shows you its answers.

## What it touches

- **Reads database files in your vault.** Read-only, always. It never writes
  to your databases, and it cannot alter your data.
- **Writes the dashboards you save**, as ordinary files in your vault.

- **On the desktop, starts the `sqlite3` tool once per query**, when your
  computer has version 3.37.0 or newer: in safe mode (`-safe`) and read-only,
  with your query as one argument and never through a shell. Safe mode shuts
  the tool's own file and command functions. Without it, or on a phone, the
  built-in engine (sql.js) reads the database instead.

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
