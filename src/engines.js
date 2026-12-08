import { Platform, normalizePath } from 'obsidian';
import { MB, CLI_MAX_BUFFER } from './constants.js';
import { formatBytes } from './lib/format.js';
import { gateStatement, applyRowCap } from './lib/gate.js';
import { cliTable, wasmTable } from './lib/results.js';
import { bytesOfB64 } from './lib/specs.js';

/* ========================================================================
 * 2. THE ENGINES
 * ====================================================================== */

/* Every Node handle the desktop engine needs, gathered in one place behind
 * the platform check, so the module loads clean on a phone and the gates
 * can hand in fakes. */
function makeDesktopDeps() {
  /* Platform.isDesktop first: it is the guard the community directory's scanner recognises (no-nodejs-modules);
   * isDesktopApp is what makes Node's modules real. Both are false on a phone and a tablet. (1.6.4) */
  if (!Platform.isDesktop) return null;
  if (!Platform.isDesktopApp) return null;
  return {
    childProcess: require('child_process'),
    pathx: require('path'),
    fsx: require('fs'),
  };
}

/* SQLite accepts a file: URI; percent, question mark and hash are the only
 * characters that would change its meaning, so only those are encoded. */
function dbFileUri(absPath) {
  return 'file:' + String(absPath).replace(/[%?#]/g, (c) => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')) + '?mode=ro';
}

function detectCli(deps, bin) {
  return new Promise((resolve) => {
    let done = false;
    try {
      deps.childProcess.execFile(bin || 'sqlite3', ['--version'], { timeout: 5000 }, (err, stdout) => {
        if (done) return;
        done = true;
        if (err) { resolve({ ok: false, reason: 'The sqlite3 command line tool was not found.' }); return; }
        const version = String(stdout).trim().split(' ')[0];
        /* Every query runs with -safe (see cliQuery), which sqlite3 has from
         * 3.37.0. An older tool is not used: the built-in engine takes over. */
        if (!cliSupportsSafe(version)) {
          resolve({ ok: false, version, reason: 'The sqlite3 command line tool is ' + (version || 'of an unknown version') + '; this viewer needs 3.37.0 or newer for its safe mode, so it uses the built-in engine instead.' });
          return;
        }
        resolve({ ok: true, version });
      });
    } catch (e) {
      if (!done) { done = true; resolve({ ok: false, reason: 'The sqlite3 command line tool was not found.' }); }
    }
  });
}

/* -safe arrived in sqlite3 3.37.0 (2021-11-27). */
function cliSupportsSafe(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version || ''));
  if (!m) return false;
  const [maj, min] = [Number(m[1]), Number(m[2])];
  return maj > 3 || (maj === 3 && min >= 37);
}

/* ENGINE A: one sqlite3 process per query. The SQL is an argument, never a
 * shell string. Read-only twice over: the -readonly flag and mode=ro in the
 * URI. A busy timeout retries for a few seconds when another app is
 * writing to the database at that moment (live gate: the engagement loop
 * held a write lock and every tile failed with "database is locked").
 * Safe mode (-safe) keeps the shell's own file and command functions shut.
 * A query that runs too long is killed, and says so in plain words. */
function cliQuery(deps, { bin, absPath, sql, timeoutMs, maxBuffer }) {
  return new Promise((resolve, reject) => {
    /* -safe: read-only protects the database file, not the computer. The
     * sqlite3 shell adds functions that reach the disk and the shell
     * (writefile, readfile, edit, load_extension, fsdir); safe mode refuses
     * them, and the gate refuses them by name as a second wall. */
    const args = ['-safe', '-readonly', '-json', '-cmd', '.timeout 5000', dbFileUri(absPath), sql];
    deps.childProcess.execFile(
      bin || 'sqlite3',
      args,
      { timeout: timeoutMs || 30000, maxBuffer: maxBuffer || CLI_MAX_BUFFER, killSignal: 'SIGKILL', windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          if (err.killed) {
            reject(new Error('The query was stopped after ' + Math.round((timeoutMs || 30000) / 1000) + ' seconds. Narrow it down, for example with a date range or a LIMIT.'));
            return;
          }
          let detail = String(stderr || err.message || '').trim().replace(/^Error:\s*/i, '');
          if (/database is locked|database table is locked/i.test(detail)) {
            detail += '. Another app is writing to this database right now; try again in a moment.';
          }
          reject(new Error(detail || 'The query failed.'));
          return;
        }
        try {
          resolve(cliTable(stdout));
        } catch (e) {
          reject(new Error('The result could not be read as JSON. ' + e.message));
        }
      }
    );
  });
}

/* ENGINE B: sql.js. The whole database file is loaded into memory, so the
 * caller checks the size cap first. The wasm module loads once per session;
 * an open database is kept until the file on disk changes. */
class WasmEngine {
  constructor(plugin) {
    this.plugin = plugin;
    this.SQL = null;
    this.open = new Map(); /* dbPath -> { db, mtime, size } */
  }

  /* The sql.js wasm, from the plugin folder when a standalone
   * sql-wasm.wasm is installed there (manual installs), otherwise the copy
   * embedded at the end of main.js. Obsidian's community-directory installer
   * downloads exactly three files (main.js, manifest.json, styles.css), so a
   * directory install runs on the embedded copy. The JavaScript half of
   * sql.js is always the code embedded in main.js: code is never read from
   * disk and evaluated. */
  async loadWasm() {
    const adapter = this.plugin.app.vault.adapter;
    const wasmPath = this.plugin.manifest.dir + '/sql-wasm.wasm';
    try {
      if (await adapter.exists(wasmPath)) return new Uint8Array(await adapter.readBinary(wasmPath));
    } catch (e) {
      /* A half-copied or unreadable standalone file falls through to the
       * embedded copy rather than breaking the engine. */
    }
    return bytesOfB64(EMBEDDED_SQL_WASM_B64);
  }

  async init() {
    if (this.SQL) return;
    const wasmBinary = await this.loadWasm();
    const initSqlJs = sqlJsModule(typeof require === 'function' ? require : undefined);
    if (typeof initSqlJs !== 'function') throw new Error('The embedded sql.js did not load.');
    this.SQL = await initSqlJs({ wasmBinary });
  }

  async database(dbPath) {
    const adapter = this.plugin.app.vault.adapter;
    const stat = await adapter.stat(dbPath);
    if (!stat) throw new Error('The database file was not found at ' + dbPath + '.');
    const cached = this.open.get(dbPath);
    if (cached && cached.mtime === stat.mtime && cached.size === stat.size) return cached.db;
    if (cached) { try { cached.db.close(); } catch (e) { /* already gone */ } this.open.delete(dbPath); }
    await this.init();
    const bytes = await adapter.readBinary(dbPath);
    const db = new this.SQL.Database(new Uint8Array(bytes));
    this.open.set(dbPath, { db, mtime: stat.mtime, size: stat.size });
    return db;
  }

  async query(dbPath, sql) {
    const db = await this.database(dbPath);
    return wasmTable(db.exec(sql));
  }

  closeAll() {
    for (const { db } of this.open.values()) { try { db.close(); } catch (e) { /* already gone */ } }
    this.open.clear();
  }
}

/* The one place a query happens. Gate first, cap second, engine third. */
class QueryService {
  constructor(plugin, deps) {
    this.plugin = plugin;
    this.deps = deps === undefined ? makeDesktopDeps() : deps;
    this.cli = null; /* { ok, version | reason } after detect() */
    this.wasm = new WasmEngine(plugin);
  }

  async detect() {
    if (!this.deps) { this.cli = { ok: false, reason: 'Not on a desktop.' }; return this.cli; }
    this.cli = await detectCli(this.deps, this.plugin.settings.sqlite3Path || 'sqlite3');
    return this.cli;
  }

  cliReady() { return !!(this.deps && this.cli && this.cli.ok); }

  /* Which engine answers for this database, or a plain reason why none can. */
  async engineFor(dbPath) {
    const adapter = this.plugin.app.vault.adapter;
    const stat = await adapter.stat(dbPath);
    if (!stat) return { engine: null, reason: 'The database file was not found at ' + dbPath + '.' };
    if (this.cliReady()) return { engine: 'cli', size: stat.size };
    const capBytes = this.plugin.settings.mobileCapMb * MB;
    if (stat.size <= capBytes) return { engine: 'wasm', size: stat.size };
    const where = this.deps
      ? 'The sqlite3 command line tool was not found, and this database is too big to load into memory'
      : 'This database is too big to load into memory on this device';
    return {
      engine: null,
      size: stat.size,
      reason: where + ' (' + formatBytes(stat.size) + ', the cap is ' + this.plugin.settings.mobileCapMb + ' MB). Dashboards for it still work from the desktop cache.',
    };
  }

  absPathOf(dbPath) {
    const adapter = this.plugin.app.vault.adapter;
    if (typeof adapter.getBasePath !== 'function') throw new Error('No file system path on this device.');
    return this.deps.pathx.join(adapter.getBasePath(), ...dbPath.split('/'));
  }

  /* Run one read-only statement. `cap` adds a LIMIT to an uncapped SELECT;
   * pass 0 to trust the query (the browser builds its own LIMIT). */
  async query(dbPath, sql, { cap } = {}) {
    const gate = gateStatement(sql);
    if (!gate.ok) throw new Error(gate.reason);
    let finalSql = sql;
    let capped = false;
    let rowCap = null;
    if (cap) {
      const r = applyRowCap(sql, cap);
      finalSql = r.sql;
      capped = r.capped;
      rowCap = r.cap;
    }
    const choice = await this.engineFor(dbPath);
    if (!choice.engine) throw new Error(choice.reason);
    const t0 = Date.now();
    let table;
    if (choice.engine === 'cli') {
      table = await cliQuery(this.deps, {
        bin: this.plugin.settings.sqlite3Path || 'sqlite3',
        absPath: this.absPathOf(dbPath),
        sql: finalSql,
        timeoutMs: this.plugin.settings.queryTimeoutSec * 1000,
      });
    } else {
      table = await this.wasm.query(dbPath, finalSql);
    }
    if (capped === 'probe' && rowCap !== null) {
      if (table.rows.length > rowCap) {
        table.rows = table.rows.slice(0, rowCap);
        capped = true;
      } else {
        capped = false;
      }
    }
    return { columns: table.columns, rows: table.rows, ms: Date.now() - t0, engine: choice.engine, capped };
  }
}

/* Move the databases a migration plan names, through the vault adapter,
 * never overwriting. Injected adapter = testable with a fake. */
async function executeMigration(adapter, plan) {
  const results = [];
  await ensureFolder(adapter, plan.targetRoot);
  for (const move of plan.moves) {
    if (!(await adapter.exists(move.from))) {
      results.push({ from: move.from, to: move.to, ok: false, reason: 'the file is gone' });
      continue;
    }
    if (await adapter.exists(move.to)) {
      results.push({ from: move.from, to: move.to, ok: false, reason: 'a file already exists at ' + move.to });
      continue;
    }
    await adapter.rename(move.from, move.to);
    for (const side of move.sidecars) {
      if ((await adapter.exists(side.from)) && !(await adapter.exists(side.to))) {
        await adapter.rename(side.from, side.to);
      }
    }
    results.push({ from: move.from, to: move.to, ok: true });
  }
  return results;
}

async function ensureFolder(adapter, folder) {
  const parts = normalizePath(folder).split('/');
  let path = '';
  for (const part of parts) {
    path = path ? path + '/' + part : part;
    if (!(await adapter.exists(path))) await adapter.mkdir(path);
  }
}

export { dbFileUri, detectCli, cliSupportsSafe, cliQuery, QueryService, executeMigration, ensureFolder };
