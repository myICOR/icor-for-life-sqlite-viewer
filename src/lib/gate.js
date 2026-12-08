import { ALLOWED_KEYWORDS, WRITE_VERBS_RE, READ_PRAGMAS, READ_PRAGMA_FUNCS } from '../constants.js';

/* --------------------------------------------------- the statement gate -- */

/* Blank out comments and the contents of every string and quoted identifier,
 * keeping the length, so the gate can look for keywords and semicolons
 * without being fooled by 'attach' inside a string. Handles 'text' with ''
 * escapes, "identifiers", `identifiers`, [identifiers], -- comments and
 * block comments. Returns null when a quote never closes. */
function stripSqlNoise(sql) {
  const src = String(sql);
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      for (;;) {
        if (j >= n) return null;
        if (src[j] === c) {
          if (src[j + 1] === c) { j += 2; continue; }
          break;
        }
        j++;
      }
      out += c + ' '.repeat(j - i - 1) + c;
      i = j + 1;
    } else if (c === '[') {
      const j = src.indexOf(']', i + 1);
      if (j < 0) return null;
      out += '[' + ' '.repeat(j - i - 1) + ']';
      i = j + 1;
    } else if (c === '-' && src[i + 1] === '-') {
      let j = src.indexOf('\n', i);
      if (j < 0) j = n;
      out += ' '.repeat(j - i);
      i = j;
    } else if (c === '/' && src[i + 1] === '*') {
      const j = src.indexOf('*/', i + 2);
      if (j < 0) return null;
      out += ' '.repeat(j + 2 - i);
      i = j + 2;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

function firstKeywordOf(stripped) {
  const m = /^\s*([a-zA-Z_]+)/.exec(stripped);
  return m ? m[1].toLowerCase() : '';
}

/* Functions the sqlite3 shell (and some builds) add that read or write
 * files, start programs or load native code. Refused by name; strings and
 * quoted identifiers are masked before this runs, so a column or a value
 * spelled "edit" does not trip it. */
const DISK_FUNCS_RE = /\b(writefile|readfile|edit|load_extension|fsdir|zipfile|sqlar_uncompress|lsmode)\s*\(/i;

/* The gate every statement passes before any engine sees it. Exactly one
 * statement, read-only verbs only, no ATTACH. Returns { ok: true } or
 * { ok: false, reason } with the reason in plain words. */
function gateStatement(sql) {
  if (!sql || !String(sql).trim()) {
    return { ok: false, reason: 'The query is empty.' };
  }
  const stripped = stripSqlNoise(sql);
  if (stripped === null) {
    return { ok: false, reason: 'A quote or comment never closes. Check the query for an unmatched \' or /*.' };
  }
  if (!stripped.trim()) {
    return { ok: false, reason: 'The query is empty.' };
  }
  const semi = stripped.indexOf(';');
  if (semi >= 0 && stripped.slice(semi + 1).trim() !== '') {
    return { ok: false, reason: 'One statement at a time. Remove everything after the first semicolon.' };
  }
  const kw = firstKeywordOf(stripped);
  if (!ALLOWED_KEYWORDS.has(kw)) {
    return { ok: false, reason: 'Only read queries run here. Start with SELECT, WITH, PRAGMA or EXPLAIN.' };
  }
  if (/\b(attach|detach)\b/i.test(stripped)) {
    return { ok: false, reason: 'ATTACH is not allowed. This viewer reads one database at a time.' };
  }
  /* A WITH clause (or anything else) must not lead into a write. SQLite
   * accepts WITH x AS (...) DELETE/INSERT/UPDATE as one statement, so the
   * write verbs are refused wherever they appear as words in the stripped
   * statement. Identifiers and strings are already masked, so a column
   * named "delete" cannot trip this and a bare verb cannot hide. */
  if (DISK_FUNCS_RE.test(stripped)) {
    return { ok: false, reason: 'That function reaches files or programs outside the database (writefile, readfile, edit, load_extension, fsdir, zipfile), so it is refused here.' };
  }
  if (WRITE_VERBS_RE.test(stripped)) {
    return { ok: false, reason: 'Only read queries run here. A statement that writes (INSERT, UPDATE, DELETE, CREATE, DROP, ALTER, VACUUM and friends) is refused, even behind a WITH clause.' };
  }
  /* PRAGMA is a family, and half the family writes. Only the read-only
   * introspection PRAGMAs pass, and never a set form. SQLite spells a set
   * two ways, "PRAGMA name = value" and "PRAGMA name(value)", so a
   * parenthesized argument counts as a set for every scalar PRAGMA; parens
   * stay legal only for the introspection PRAGMAs that genuinely take an
   * argument, like table_info('t') or integrity_check(10). */
  if (kw === 'pragma') {
    const m = /^\s*pragma\s+([a-z0-9_]+)\s*(=|\()?/i.exec(stripped);
    const name = m && m[1] ? m[1].toLowerCase() : '';
    if (!READ_PRAGMAS.has(name)) {
      return { ok: false, reason: 'That PRAGMA can change the database. Only read-only PRAGMAs run here, for example table_info, index_list or integrity_check.' };
    }
    if (m && m[2] && (m[2] === '=' || !READ_PRAGMA_FUNCS.has(name))) {
      return { ok: false, reason: 'A PRAGMA given a value can change the database. Only the bare read form of ' + name + ' runs here.' };
    }
  }
  return { ok: true };
}

/* Add a LIMIT to a browsing query that has none, so a careless SELECT over
 * fifteen million rows comes back as a page, not a flood. PRAGMA and
 * EXPLAIN are left alone; a query that already limits itself is trusted.
 * Fetches cap+1 rows so the caller can detect whether more exist. */
function applyRowCap(sql, cap) {
  const stripped = stripSqlNoise(sql);
  if (stripped === null) return { sql, capped: false, cap: null };
  const kw = firstKeywordOf(stripped);
  if (kw !== 'select' && kw !== 'with') return { sql, capped: false, cap: null };
  if (/\blimit\b/i.test(stripped)) return { sql, capped: false, cap: null };
  const trimmed = String(sql).replace(/[\s;]+$/, '');
  const limit = Math.max(1, Math.floor(cap));
  return { sql: trimmed + ' LIMIT ' + (limit + 1), capped: 'probe', cap: limit };
}

export { stripSqlNoise, gateStatement, applyRowCap };
