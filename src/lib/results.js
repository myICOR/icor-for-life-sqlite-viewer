/* ------------------------------------------------------- result shaping -- */

/* `sqlite3 -json` prints an array of objects, or nothing at all for zero
 * rows. Key order follows column order, which JSON.parse preserves. */
function cliTable(stdout) {
  const text = String(stdout || '').trim();
  if (text === '') return { columns: [], rows: [] };
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed) || parsed.length === 0) return { columns: [], rows: [] };
  const columns = Object.keys(parsed[0]);
  return { columns, rows: parsed.map((o) => columns.map((c) => o[c])) };
}

/* sql.js `exec` returns [{ columns, values }], or [] for zero rows. */
function wasmTable(result) {
  if (!Array.isArray(result) || result.length === 0) return { columns: [], rows: [] };
  return { columns: result[0].columns.slice(), rows: result[0].values.map((r) => r.slice()) };
}

function toCsv(columns, rows) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const lines = [columns.map(cell).join(',')];
  for (const row of rows) lines.push(row.map(cell).join(','));
  return lines.join('\r\n') + '\r\n';
}

export { cliTable, wasmTable, toCsv };
