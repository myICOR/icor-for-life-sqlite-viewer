/* ------------------------------------------------------- query building -- */

function quoteIdent(name) { return '"' + String(name).replace(/"/g, '""') + '"'; }

function quoteLiteral(value) { return "'" + String(value).replace(/'/g, "''") + "'"; }

/* A per-column text filter becomes a LIKE over the text form of the value,
 * with the member's %, _ and \ treated as plain characters. */
function filterClause(column, text) {
  const pattern = '%' + String(text).replace(/[\\%_]/g, (m) => '\\' + m) + '%';
  return 'CAST(' + quoteIdent(column) + ' AS TEXT) LIKE ' + quoteLiteral(pattern) + " ESCAPE '\\'";
}

function whereOf(filters) {
  const parts = [];
  for (const [col, text] of Object.entries(filters || {})) {
    if (text !== '' && text !== null && text !== undefined) parts.push(filterClause(col, text));
  }
  return parts.length ? ' WHERE ' + parts.join(' AND ') : '';
}

function buildBrowseQuery(table, { filters, sortCol, sortDir, limit, offset } = {}) {
  let sql = 'SELECT * FROM ' + quoteIdent(table) + whereOf(filters);
  if (sortCol) sql += ' ORDER BY ' + quoteIdent(sortCol) + (sortDir === 'desc' ? ' DESC' : ' ASC');
  sql += ' LIMIT ' + Math.max(1, Math.floor(limit || 50));
  sql += ' OFFSET ' + Math.max(0, Math.floor(offset || 0));
  return sql;
}

function buildCountQuery(table, { filters } = {}) {
  return 'SELECT COUNT(*) AS n FROM ' + quoteIdent(table) + whereOf(filters);
}

export { quoteIdent, quoteLiteral, filterClause, buildBrowseQuery, buildCountQuery };
