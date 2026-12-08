/* The lint gate (npm run lint, part of npm run gate).
 *
 * src/ is linted with the community directory's own scanner, eslint-plugin-obsidianmd (the rules the directory
 * applies), so a finding shows here before it shows in a listing; the few rules set differently below say why.
 * test/icor-kit.verify.mjs is written by ICOR Objects' kit/sync.mjs, so it is not linted here. The names main.js gives every module from outside
 * the bundle are declared as globals: `IcorKit` (the ICOR kit block), `sqlJsModule` and `EMBEDDED_SQL_WASM_B64` (the
 * embedded sql.js), and CommonJS's `require` and `module` (src/main.js sets module.exports; the desktop engine
 * requires child_process and path inside a function, behind Platform.isDesktopApp, so a phone never loads them).
 * The tests, the build and the scripts get ESLint's recommended rules. Built and vendored files are not linted:
 * main.js is made from src/, vendor/sql-wasm.js is sql.js as it ships. src/icor-kit.js is the ICOR kit as kit/sync.mjs
 * writes it. */
import js from '@eslint/js';
import globals from 'globals';
import obsidianmd from 'eslint-plugin-obsidianmd';
/* The rule's own brand list (a `brands` option replaces it, so ours is added to it). */
import { DEFAULT_BRANDS } from 'eslint-plugin-obsidianmd/dist/lib/rules/ui/brands.js';

const unused = ['error', { caughtErrors: 'none', ignoreRestSiblings: true }];
/* The scanner's recommended set, aimed at src/ only: a part for every file, or for JavaScript, applies to the modules in src/;
   the parts for TypeScript (there is none) and for package.json stay as they are. */
const forSrc = (c) => (!c.files || c.files.every((f) => typeof f === 'string' && f.startsWith('**/*.') && /\bjs\b/.test(f)) ? { ...c, files: ['src/**/*.js'] } : c);

export default [
  { ignores: ['main.js', 'vendor/**', 'node_modules/**', 'src/icor-kit.js', 'test/icor-kit.verify.mjs'] },
  ...obsidianmd.configs.recommended.map(forSrc),
  {
    files: ['src/**/*.js'],
    plugins: { obsidianmd },
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: {
        ...globals.browser,
        IcorKit: 'readonly', sqlJsModule: 'readonly', EMBEDDED_SQL_WASM_B64: 'readonly',
        require: 'readonly', module: 'writable',
        /* Read only behind typeof: Node's Buffer on the desktop and in the gates, atob on a phone. */
        Buffer: 'readonly',
      },
    },
    rules: {
      'no-console': ['error', { allow: ['warn', 'error'] }],
      /* An unused catch binding and a rest sibling that drops a key are how this code is written. */
      '@typescript-eslint/no-unused-vars': unused,
      /* The lazy requires: Node's modules on the desktop only, and the kit handed Obsidian's module once. */
      '@typescript-eslint/no-require-imports': 'off',
      /* Sentence case, with the names that keep their own casing: the directory's brand list plus ours (ICOR,
         myICOR, SQLite) and sqlite3, the command line tool's name as it is typed. */
      'obsidianmd/ui/sentence-case': ['warn', { enforceCamelCaseLower: true, brands: [...DEFAULT_BRANDS, 'ICOR', 'myICOR', 'SQLite', 'sqlite3'] }],
    },
  },
  {
    files: ['**/*.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
    rules: { ...js.configs.recommended.rules, 'no-unused-vars': unused },
  },
];
