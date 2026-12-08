import { normalizePath } from 'obsidian';
import { DEFAULT_SETTINGS } from '../grid-rules.js';
import { baseName } from './format.js';

/* ---------------------------------------------------- migration planning -- */

/* Plan the "Move databases into the data folder" button: every database outside the
 * data folder moves to its top level, sidecars travel with their database,
 * nothing is ever overwritten. Pure: takes paths, returns the plan. */
function planMigration(dbPaths, existingPaths, targetRoot) {
  const root = normalizePath(targetRoot || DEFAULT_SETTINGS.dataFolder);
  const moves = [];
  const skips = [];
  const claimed = new Set();
  for (const from of dbPaths) {
    if (from === root || from.startsWith(root + '/')) {
      skips.push({ path: from, reason: 'already inside ' + root });
      continue;
    }
    const to = root + '/' + baseName(from);
    if (existingPaths.has(to) || claimed.has(to)) {
      skips.push({ path: from, reason: 'a file named ' + baseName(from) + ' already exists in ' + root });
      continue;
    }
    claimed.add(to);
    const sidecars = [];
    for (const suffix of ['-wal', '-shm']) {
      if (existingPaths.has(from + suffix)) sidecars.push({ from: from + suffix, to: to + suffix });
    }
    moves.push({ from, to, sidecars });
  }
  return { moves, skips, targetRoot: root };
}

export { planMigration };
