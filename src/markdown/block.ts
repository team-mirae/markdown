import { renderInline } from './inline.js';
import { decodeEntities, escapeHtml, normalizeLabel, slugify, stripTags, unescapeMarkdown, type Refs } from './util.js';

/**
 * Block-level Markdown (CommonMark + GFM tables, task lists, strikethrough, autolinks, alerts).
 *
 * Parsing runs in two passes: blocks are collected first (gathering link reference definitions
 * along the way), then inline content is rendered once every reference is known.
 */

interface Line {
  s: string;
  /** Zero-based line number in the original source. */
  n: number;
}

type Align = '' | 'left' | 'center' | 'right';

interface ListItem {
  /** null when the item is not a task; otherwise whether it is checked. */
  task: boolean | null;
  line: number;
  c: Block[];
}

type Block =
  | { t: 'h'; level: number; raw: string }
  | { t: 'p'; raw: string }
  | { t: 'code'; lang: string; text: string }
  | { t: 'quote'; alert: string | null; c: Block[] }
  | { t: 'list'; ordered: boolean; start: number; tight: boolean; items: ListItem[] }
  | { t: 'table'; align: Align[]; head: string[]; rows: string[][] }
  | { t: 'hr' }
  | { t: 'html'; raw: string };

const RE_FENCE = /^( {0,3})(`{3,}|~{3,})[ \t]*(.*)$/;
const RE_FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const RE_ATX = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const RE_HR = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const RE_QUOTE = /^ {0,3}>/;
const RE_SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const RE_LIST = /^( {0,3})([*+-]|\d{1,9}[.)])( +|$)/;
const RE_TASK = /^\[([ xX])\](?:[ \t]+|$)/;
const RE_REF_DEF =
  /^ {0,3}\[((?:[^\]\\]|\\.)+)\]:[ \t]*(<[^>\n]*>|\S+)(?:[ \t]+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\((?:[^)\\]|\\.)*\)))?[ \t]*$/;
const RE_DELIM_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const RE_ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/i;

const HTML_RAW_TAGS = /^ {0,3}<(script|pre|style|textarea)(?:[\s>]|$)/i;
const HTML_BLOCK_TAGS =
  /^ {0,3}<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?:[\s/>]|$)/i;
const HTML_ANY_TAG =
  /^ {0,3}(?:<[a-zA-Z][a-zA-Z0-9-]*(?:\s+[a-zA-Z_:][a-zA-Z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>|<\/[a-zA-Z][a-zA-Z0-9-]*\s*>)[ \t]*$/;

const isBlank = (s: string) => /^[ \t]*$/.test(s);

function indentOf(s: string): number {
  let i = 0;
  while (s[i] === ' ') i++;
  return i;
}

function stripIndent(s: string, n: number): string {
  let i = 0;
  while (i < n && s[i] === ' ') i++;
  return s.slice(i);
}

function expandTabs(s: string): string {
  if (!s.includes('\t')) return s;
  let out = '';
  for (const ch of s) {
    if (ch === '\t') out += ' '.repeat(4 - (out.length % 4));
    else out += ch;
  }
  return out;
}

function openFence(s: string): RegExpExecArray | null {
  const m = RE_FENCE.exec(s);
  return m && !(m[2]![0] === '`' && m[3]!.includes('`')) ? m : null;
}

interface Marker {
  ordered: boolean;
  delim: string;
  start: number;
  /** Column where the item's content begins. */
  indent: number;
  content: string;
  empty: boolean;
}

function listMarker(s: string): Marker | null {
  const m = RE_LIST.exec(s);
  if (!m) return null;
  const marker = m[2]!;
  const markerEnd = m[1]!.length + marker.length;
  let spaces = m[3]!.length;
  const empty = isBlank(s.slice(markerEnd));
  if (empty || spaces > 4) spaces = 1;
  const ordered = marker.length > 1 || /\d/.test(marker);
  return {
    ordered,
    delim: marker[marker.length - 1]!,
    start: ordered ? parseInt(marker, 10) : 1,
    indent: markerEnd + spaces,
    content: empty ? '' : s.slice(markerEnd + spaces),
    empty,
  };
}

function htmlBlockStart(s: string, inParagraph: boolean): 'raw' | 'comment' | 'blank' | null {
  if (HTML_RAW_TAGS.test(s)) return 'raw';
  if (/^ {0,3}<!--/.test(s)) return 'comment';
  if (HTML_BLOCK_TAGS.test(s)) return 'blank';
  if (!inParagraph && HTML_ANY_TAG.test(s) && !/^ {0,3}<\/?(?:script|pre|style|textarea)\b/i.test(s)) return 'blank';
  return null;
}

function splitRow(s: string): string[] {
  let row = s.trim();
  if (row.startsWith('|')) row = row.slice(1);
  if (row.endsWith('|') && !row.endsWith('\\|')) row = row.slice(0, -1);
  const cells: string[] = [];
  let cur = '';
  for (let i = 0; i < row.length; i++) {
    const c = row[i];
    if (c === '\\' && row[i + 1] === '|') {
      cur += '|';
      i++;
    } else if (c === '|') {
      cells.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

function tableStart(lines: Line[], i: number): number {
  const head = lines[i]?.s;
  const delim = lines[i + 1]?.s;
  if (head === undefined || delim === undefined || !head.includes('|') || !RE_DELIM_ROW.test(delim)) return 0;
  if (!delim.includes('|') && !head.trim().startsWith('|')) return 0;
  const cols = splitRow(head).length;
  return cols === splitRow(delim).length ? cols : 0;
}

/** Whether a line can interrupt a paragraph (or end a lazy continuation). */
function interrupts(s: string): boolean {
  if (RE_ATX.test(s) || RE_HR.test(s) || RE_QUOTE.test(s) || openFence(s)) return true;
  if (htmlBlockStart(s, true)) return true;
  const m = listMarker(s);
  return !!m && !m.empty && (!m.ordered || m.start === 1);
}

class BlockParser {
  readonly refs: Refs = new Map();

  parse(lines: Line[]): Block[] {
    const out: Block[] = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i]!;
      const s = line.s;
      if (isBlank(s)) {
        i++;
        continue;
      }

      if (indentOf(s) >= 4) {
        const buf: string[] = [];
        while (i < lines.length && (indentOf(lines[i]!.s) >= 4 || isBlank(lines[i]!.s))) {
          buf.push(lines[i]!.s.slice(4));
          i++;
        }
        while (buf.length && isBlank(buf[buf.length - 1]!)) buf.pop();
        out.push({ t: 'code', lang: '', text: buf.join('\n') });
        continue;
      }

      const fence = openFence(s);
      if (fence) {
        const indent = fence[1]!.length;
        const marker = fence[2]!;
        const buf: string[] = [];
        i++;
        while (i < lines.length) {
          const close = RE_FENCE_CLOSE.exec(lines[i]!.s);
          if (close && close[1]![0] === marker[0] && close[1]!.length >= marker.length) {
            i++;
            break;
          }
          buf.push(stripIndent(lines[i]!.s, indent));
          i++;
        }
        out.push({ t: 'code', lang: unescapeMarkdown(fence[3]!.trim().split(/\s+/)[0] ?? ''), text: buf.join('\n') });
        continue;
      }

      const atx = RE_ATX.exec(s);
      if (atx) {
        let raw = atx[2]!.replace(/[ \t]+#+[ \t]*$/, '');
        if (/^[ \t]*#+[ \t]*$/.test(raw)) raw = '';
        out.push({ t: 'h', level: atx[1]!.length, raw: raw.trim() });
        i++;
        continue;
      }

      if (RE_HR.test(s)) {
        out.push({ t: 'hr' });
        i++;
        continue;
      }

      if (RE_QUOTE.test(s)) {
        const buf: Line[] = [];
        let inFence = false;
        while (i < lines.length) {
          const l = lines[i]!;
          if (RE_QUOTE.test(l.s)) {
            const inner = l.s.replace(/^ {0,3}> ?/, '');
            if (openFence(inner) || RE_FENCE_CLOSE.test(inner)) inFence = !inFence;
            buf.push({ s: inner, n: l.n });
          } else if (!isBlank(l.s) && !inFence && buf.length && !isBlank(buf[buf.length - 1]!.s) && !interrupts(l.s)) {
            buf.push(l);
          } else break;
          i++;
        }
        const alert = buf[0] ? RE_ALERT.exec(buf[0].s) : null;
        out.push({
          t: 'quote',
          alert: alert ? alert[1]!.toLowerCase() : null,
          c: this.parse(alert ? buf.slice(1) : buf),
        });
        continue;
      }

      const html = htmlBlockStart(s, false);
      if (html) {
        const buf: string[] = [];
        const end =
          html === 'raw'
            ? /<\/(?:script|pre|style|textarea)>/i
            : html === 'comment'
              ? /-->/
              : null;
        while (i < lines.length) {
          const l = lines[i]!.s;
          if (!end && isBlank(l)) break;
          buf.push(l);
          i++;
          if (end?.test(l)) break;
        }
        out.push({ t: 'html', raw: buf.join('\n') });
        continue;
      }

      if (listMarker(s) && !RE_HR.test(s)) {
        i = this.parseList(lines, i, out);
        continue;
      }

      const cols = tableStart(lines, i);
      if (cols) {
        const align = splitRow(lines[i + 1]!.s).map((c): Align => {
          const l = c.startsWith(':');
          const r = c.endsWith(':');
          return l && r ? 'center' : r ? 'right' : l ? 'left' : '';
        });
        const fit = (cells: string[]) => Array.from({ length: cols }, (_, k) => cells[k] ?? '');
        const head = fit(splitRow(s));
        const rows: string[][] = [];
        i += 2;
        while (i < lines.length && !isBlank(lines[i]!.s) && !interrupts(lines[i]!.s)) {
          rows.push(fit(splitRow(lines[i]!.s)));
          i++;
        }
        out.push({ t: 'table', align, head, rows });
        continue;
      }

      i = this.parseParagraph(lines, i, out);
    }
    return out;
  }

  private parseParagraph(lines: Line[], i: number, out: Block[]): number {
    const buf: string[] = [lines[i]!.s];
    i++;
    let setext = 0;
    while (i < lines.length) {
      const s = lines[i]!.s;
      if (isBlank(s)) break;
      const se = RE_SETEXT.exec(s);
      if (se) {
        setext = se[1]![0] === '=' ? 1 : 2;
        i++;
        break;
      }
      if (interrupts(s) || tableStart(lines, i)) break;
      buf.push(s);
      i++;
    }
    // Link reference definitions may only open a paragraph.
    while (buf.length) {
      const m = RE_REF_DEF.exec(buf[0]!);
      if (!m) break;
      const key = normalizeLabel(m[1]!);
      let href = m[2]!;
      if (href.startsWith('<')) href = href.slice(1, -1);
      if (!this.refs.has(key)) {
        this.refs.set(key, {
          href: unescapeMarkdown(href),
          title: m[3] ? unescapeMarkdown(m[3].slice(1, -1)) : undefined,
        });
      }
      buf.shift();
    }
    if (!buf.length) return i;
    const raw = buf.map((l) => l.replace(/^[ \t]+/, '')).join('\n').replace(/[ \t]+$/, '');
    out.push(setext ? { t: 'h', level: setext, raw } : { t: 'p', raw });
    return i;
  }

  private parseList(lines: Line[], i: number, out: Block[]): number {
    const first = listMarker(lines[i]!.s)!;
    const items: ListItem[] = [];
    let tight = true;
    let blankBefore = false;
    while (i < lines.length) {
      const startLine = lines[i]!;
      const mk = listMarker(startLine.s);
      if (!mk || mk.ordered !== first.ordered || mk.delim !== first.delim || RE_HR.test(startLine.s)) break;
      if (blankBefore) tight = false;
      const buf: Line[] = [{ s: mk.content, n: startLine.n }];
      i++;
      let inFence = !!openFence(mk.content);
      while (i < lines.length) {
        const l = lines[i]!;
        if (isBlank(l.s)) {
          if (mk.empty && buf.length === 1) break;
          buf.push({ s: '', n: l.n });
          i++;
          continue;
        }
        if (indentOf(l.s) >= mk.indent) {
          const inner = l.s.slice(mk.indent);
          if (openFence(inner) || RE_FENCE_CLOSE.test(inner)) inFence = !inFence;
          buf.push({ s: inner, n: l.n });
          i++;
          continue;
        }
        const prev = buf[buf.length - 1]!.s;
        if (!inFence && !isBlank(prev) && !interrupts(l.s) && !listMarker(l.s) && !tableStart(lines, i)) {
          buf.push(l);
          i++;
          continue;
        }
        break;
      }
      let trailing = 0;
      while (buf.length > 1 && isBlank(buf[buf.length - 1]!.s)) {
        buf.pop();
        trailing++;
      }
      blankBefore = trailing > 0;

      // A blank line followed by a direct child (shallow indent) makes the list loose.
      let fenced = false;
      for (let k = 0; k < buf.length - 1; k++) {
        const s = buf[k]!.s;
        if (openFence(s) || RE_FENCE_CLOSE.test(s)) fenced = !fenced;
        if (!fenced && isBlank(s) && !isBlank(buf[k + 1]!.s) && indentOf(buf[k + 1]!.s) < 4) tight = false;
      }

      let task: boolean | null = null;
      const tm = RE_TASK.exec(buf[0]!.s);
      if (tm) {
        task = tm[1] !== ' ';
        buf[0] = { s: buf[0]!.s.slice(tm[0].length), n: buf[0]!.n };
      }
      items.push({ task, line: startLine.n, c: this.parse(buf) });
    }
    out.push({ t: 'list', ordered: first.ordered, start: first.start, tight, items });
    return i;
  }
}

class Renderer {
  private readonly slugs = new Map<string, number>();
  private taskIndex = 0;

  constructor(
    private readonly refs: Refs,
    private readonly taskToken: string,
  ) {}

  inline(raw: string): string {
    return renderInline(raw, this.refs);
  }

  blocks(blocks: Block[], tight = false): string {
    return blocks.map((b) => this.block(b, tight)).join('');
  }

  private slug(html: string): string {
    const base = slugify(decodeEntities(stripTags(html))) || 'section';
    const seen = this.slugs.get(base);
    this.slugs.set(base, (seen ?? 0) + 1);
    return seen === undefined ? base : `${base}-${seen}`;
  }

  private block(b: Block, tight: boolean): string {
    switch (b.t) {
      case 'h': {
        const html = this.inline(b.raw);
        return `<h${b.level} id="${escapeHtml(this.slug(html))}">${html}</h${b.level}>\n`;
      }
      case 'p':
        return tight ? `${this.inline(b.raw)}\n` : `<p>${this.inline(b.raw)}</p>\n`;
      case 'code': {
        const cls = b.lang ? ` class="language-${escapeHtml(b.lang)}"` : '';
        return `<pre><code${cls}>${escapeHtml(b.text)}${b.text ? '\n' : ''}</code></pre>\n`;
      }
      case 'quote': {
        if (!b.alert) return `<blockquote>\n${this.blocks(b.c)}</blockquote>\n`;
        const title = b.alert[0]!.toUpperCase() + b.alert.slice(1);
        return `<div class="markdown-alert markdown-alert-${b.alert}"><p class="markdown-alert-title">${title}</p>\n${this.blocks(b.c)}</div>\n`;
      }
      case 'list': {
        const tag = b.ordered ? 'ol' : 'ul';
        const start = b.ordered && b.start !== 1 ? ` start="${b.start}"` : '';
        const hasTasks = b.items.some((it) => it.task !== null);
        const items = b.items
          .map((it) => {
            if (it.task === null) return `<li>${this.blocks(it.c, b.tight)}</li>\n`;
            const box = `<input type="checkbox" data-task="${this.taskToken}:${it.line}:${this.taskIndex++}"${it.task ? ' checked' : ''} /> `;
            return `<li class="task-list-item">${box}${this.blocks(it.c, b.tight)}</li>\n`;
          })
          .join('');
        return `<${tag}${start}${hasTasks ? ' class="contains-task-list"' : ''}>\n${items}</${tag}>\n`;
      }
      case 'table': {
        const align = (k: number) => (b.align[k] ? ` align="${b.align[k]}"` : '');
        const head = b.head.map((c, k) => `<th${align(k)}>${this.inline(c)}</th>`).join('');
        const rows = b.rows
          .map((r) => `<tr>${r.map((c, k) => `<td${align(k)}>${this.inline(c)}</td>`).join('')}</tr>\n`)
          .join('');
        return `<table>\n<thead>\n<tr>${head}</tr>\n</thead>\n${rows ? `<tbody>\n${rows}</tbody>\n` : ''}</table>\n`;
      }
      case 'hr':
        return '<hr />\n';
      case 'html':
        return `${b.raw}\n`;
    }
  }
}

/**
 * Renders Markdown to an (unsanitized) HTML string.
 *
 * Task-list checkboxes carry `data-task="<taskToken>:<sourceLine>:<index>"` so the preview can
 * map a click back to the source line. Only checkboxes bearing the caller's secret token are
 * honoured by the sanitizer, so raw HTML in the document cannot forge them.
 */
export function markdownToHtml(src: string, taskToken = ''): string {
  const lines = src.replace(/\r\n?/g, '\n').replace(/\u0000/g, '�').split('\n');
  const parser = new BlockParser();
  const blocks = parser.parse(lines.map((s, n) => ({ s: expandTabs(s), n })));
  return new Renderer(parser.refs, taskToken).blocks(blocks);
}
