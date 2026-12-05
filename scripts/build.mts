/**
 * Zero-dependency production build.
 *
 *   1. `tsc` type-checks and compiles src/ (TSX to CommonJS) into .build/app and sw/ into .build/sw.
 *   2. This script bundles .build/app/main.js together with React's CommonJS production builds
 *      into a single script, resolving modules with Node's own resolver.
 *   3. Assets get content hashes; index.html, the service worker and static files go to dist/.
 *
 * Run with plain Node (type stripping): `node scripts/build.mts`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { Script } from 'node:vm';

const ROOT = dirname(import.meta.dirname);
const BUILD = join(ROOT, '.build');
const DIST = join(ROOT, 'dist');
const TSC = join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');

/** Finds the end of a `{ ... }` block starting at `open`, skipping strings and comments. */
function matchBrace(code: string, open: number): number {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === '"' || c === "'" || c === '`') {
      for (i++; i < code.length && code[i] !== c; i++) if (code[i] === '\\') i++;
    } else if (c === '/' && code[i + 1] === '/') {
      i = code.indexOf('\n', i);
      if (i < 0) return -1;
    } else if (c === '/' && code[i + 1] === '*') {
      i = code.indexOf('*/', i + 2) + 1;
      if (i <= 0) return -1;
    } else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return i;
  }
  return -1;
}

/**
 * Inlines `process.env.NODE_ENV` and removes the dead branch of every
 * `if ("production" === "production") { ... } else { ... }` that results. This is what keeps
 * React's development builds out of the bundle.
 */
export function foldEnv(code: string): string {
  code = code.replace(/process\.env\.NODE_ENV/g, '"production"');
  const cond = /if\s*\(\s*(["'])production\1\s*(===|!==|==|!=)\s*(["'])production\3\s*\)\s*\{/g;
  for (let m = cond.exec(code); m; m = cond.exec(code)) {
    const thenOpen = m.index + m[0].length - 1;
    const thenClose = matchBrace(code, thenOpen);
    if (thenClose < 0) break;
    let end = thenClose + 1;
    let elseBody = '';
    const elseMatch = /^\s*else\s*\{/.exec(code.slice(end));
    if (elseMatch) {
      const elseOpen = end + elseMatch[0].length - 1;
      const elseClose = matchBrace(code, elseOpen);
      if (elseClose < 0) break;
      elseBody = code.slice(elseOpen + 1, elseClose);
      end = elseClose + 1;
    }
    const taken = m[2]!.startsWith('=') ? code.slice(thenOpen + 1, thenClose) : elseBody;
    code = code.slice(0, m.index) + taken + code.slice(end);
    cond.lastIndex = m.index;
  }
  return code;
}

const REGEX_AFTER_WORD = new Set([
  'return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await',
]);

/**
 * Conservative minification: drops comments (keeping `/*!` license blocks), indentation, trailing
 * whitespace and blank lines, and collapses runs of spaces. Line breaks are kept, so automatic
 * semicolon insertion behaves exactly as before. Strings, template literals and regex literals
 * are copied verbatim.
 */
export function stripJs(code: string): string {
  const parts: string[] = [];
  let last = '';
  const put = (s: string) => {
    if (s) {
      parts.push(s);
      last = s[s.length - 1]!;
    }
  };
  let i = 0;
  /** Last significant token, used to tell a regex literal from a division. */
  let prev = '';
  const braces: number[] = []; // template-literal nesting: brace depth at each `${`
  let depth = 0;

  const word = /[A-Za-z0-9_$\u0080-￿]/;
  const emitSpace = () => {
    if (last && last !== ' ' && last !== '\n') put(' ');
  };
  const emitNewline = () => {
    if (last === ' ') {
      parts.pop();
      last = parts.length ? parts[parts.length - 1]!.slice(-1) : '';
    }
    if (last && last !== '\n') put('\n');
  };

  const copyTemplate = () => {
    // At a backtick or just after a closing `}` of a substitution; copy literal text.
    put(code[i++]);
    while (i < code.length) {
      const c = code[i]!;
      if (c === '\\') {
        put(c + code[i + 1]);
        i += 2;
      } else if (c === '`') {
        put(c);
        i++;
        prev = '`';
        return;
      } else if (c === '$' && code[i + 1] === '{') {
        put('${');
        i += 2;
        braces.push(depth);
        depth++;
        prev = '{';
        return;
      } else {
        put(c);
        i++;
      }
    }
  };

  while (i < code.length) {
    const c = code[i]!;
    const next = code[i + 1];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === ' ' || c === '﻿') {
      let nl = false;
      while (i < code.length && /[ \t\r\n ﻿]/.test(code[i]!)) {
        if (code[i] === '\n') nl = true;
        i++;
      }
      if (nl) emitNewline();
      else emitSpace();
      continue;
    }
    if (c === '/' && next === '/') {
      const end = code.indexOf('\n', i);
      i = end < 0 ? code.length : end;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      const body = code.slice(i, end < 0 ? code.length : end + 2);
      i += body.length;
      if (body.startsWith('/*!') || body.includes('@license')) {
        put(body);
        emitNewline();
      } else if (body.includes('\n')) emitNewline();
      else emitSpace();
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < code.length && code[j] !== c) j += code[j] === '\\' ? 2 : 1;
      put(code.slice(i, j + 1));
      i = j + 1;
      prev = '"';
      continue;
    }
    if (c === '`') {
      copyTemplate();
      continue;
    }
    if (c === '}' && braces.length && depth - 1 === braces[braces.length - 1]) {
      braces.pop();
      depth--;
      copyTemplate();
      continue;
    }
    if (c === '/') {
      const isRegex = prev === '' || (/^[^\w$)\]}"`]/.test(prev) && !/^(\+\+|--)$/.test(prev)) || REGEX_AFTER_WORD.has(prev);
      if (isRegex) {
        let j = i + 1;
        let cls = false;
        while (j < code.length) {
          const r = code[j];
          if (r === '\\') j++;
          else if (r === '[') cls = true;
          else if (r === ']') cls = false;
          else if (r === '/' && !cls) break;
          else if (r === '\n') throw new Error('unterminated regex literal');
          j++;
        }
        j++;
        while (j < code.length && /[a-z]/.test(code[j]!)) j++;
        put(code.slice(i, j));
        i = j;
        prev = 'x';
        continue;
      }
    }
    if (word.test(c)) {
      let j = i;
      while (j < code.length && word.test(code[j]!)) j++;
      prev = code.slice(i, j);
      put(prev);
      i = j;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    // Multi-character punctuators matter for `++`/`--` before a slash.
    prev = (c === '+' || c === '-') && next === c ? c + c : c;
    put(prev);
    i += prev.length;
  }
  return parts.join('').trim() + '\n';
}

interface Module {
  id: number;
  file: string;
  code: string;
  deps: Record<string, number>;
}

/** Bundles a CommonJS module graph into one browser script. */
export function bundle(entry: string): string {
  const modules = new Map<string, Module>();
  const add = (file: string): number => {
    const known = modules.get(file);
    if (known) return known.id;
    const mod: Module = { id: modules.size, file, code: '', deps: {} };
    modules.set(file, mod);
    let code = foldEnv(readFileSync(file, 'utf8')).replace(/^\/\/# sourceMappingURL=.*$/gm, '');
    const resolve = createRequire(file).resolve;
    for (const m of code.matchAll(/\brequire\(\s*(["'])([^"'\n]+)\1\s*\)/g)) {
      const spec = m[2]!;
      if (!(spec in mod.deps)) mod.deps[spec] = add(resolve(spec));
    }
    mod.code = code;
    return mod.id;
  };
  const entryId = add(entry);
  const list = [...modules.values()];
  const defs = list
    .map((m) => `/* ${relative(ROOT, m.file)} */\nfunction (module, exports, require) {\n${m.code}\n}`)
    .join(',\n');
  return `/*! Markdown editor. React (c) Meta Platforms, Inc. and affiliates, MIT License. */
(function () {
"use strict";
var process = { env: { NODE_ENV: "production" } };
var defs = [
${defs}
];
var deps = ${JSON.stringify(list.map((m) => m.deps))};
var cache = [];
function load(id) {
  var cached = cache[id];
  if (cached) return cached.exports;
  var module = (cache[id] = { exports: {} });
  defs[id].call(module.exports, module, module.exports, function (spec) {
    var dep = deps[id][spec];
    if (dep === undefined) throw new Error("Module not bundled: " + spec);
    return load(dep);
  });
  return module.exports;
}
load(${entryId});
})();
`;
}

function hashed(name: string, ext: string, content: string): string {
  const hash = createHash('sha256').update(content).digest('hex').slice(0, 10);
  return `assets/${name}-${hash}.${ext}`;
}

export function build(): void {
  const started = performance.now();
  rmSync(BUILD, { recursive: true, force: true });
  execFileSync(process.execPath, [TSC, '-p', ROOT], { stdio: 'inherit' });
  execFileSync(process.execPath, [TSC, '-p', join(ROOT, 'sw')], { stdio: 'inherit' });

  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(join(DIST, 'assets'), { recursive: true });
  cpSync(join(ROOT, 'public'), DIST, { recursive: true });

  const full = bundle(join(BUILD, 'app', 'main.js'));
  let js = full;
  try {
    js = stripJs(full);
    new Script(js); // syntax check; on any doubt ship the unstripped bundle
  } catch (e) {
    console.warn(`minify skipped: ${(e as Error).message}`);
    js = full;
  }
  const css = readFileSync(join(ROOT, 'src', 'styles.css'), 'utf8');
  const jsPath = hashed('app', 'js', js);
  const cssPath = hashed('styles', 'css', css);
  writeFileSync(join(DIST, jsPath), js);
  writeFileSync(join(DIST, cssPath), css);

  const html = readFileSync(join(ROOT, 'src', 'index.html'), 'utf8')
    .replace('%SCRIPT%', `/${jsPath}`)
    .replace('%STYLES%', `/${cssPath}`);
  writeFileSync(join(DIST, 'index.html'), html);

  const assets = [`/${jsPath}`, `/${cssPath}`, '/favicon.svg', '/manifest.webmanifest'];
  const version = createHash('sha256').update(html + js + css).digest('hex').slice(0, 12);
  const sw = readFileSync(join(BUILD, 'sw', 'sw.js'), 'utf8');
  writeFileSync(
    join(DIST, 'sw.js'),
    `const VERSION = ${JSON.stringify(version)};\nconst ASSETS = ${JSON.stringify(assets)};\n${sw}`,
  );

  const kb = (s: string) => `${(Buffer.byteLength(s) / 1024).toFixed(1)} KB`;
  console.log(`built dist/ in ${Math.round(performance.now() - started)} ms: ${jsPath} ${kb(js)}, ${cssPath} ${kb(css)}`);
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  if (!existsSync(TSC)) throw new Error('Run npm install first.');
  build();
}
