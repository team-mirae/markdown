import { ESCAPABLE, escapeHtml, normalizeLabel, stripTags, unescapeMarkdown, type Refs } from './util.js';

/**
 * Inline Markdown (CommonMark + GFM extensions) to an HTML string.
 *
 * Text is escaped as it is consumed. Raw inline HTML and entities pass through untouched;
 * the result is always run through the sanitizer before it reaches the page.
 */

interface HtmlNode {
  k: 'h';
  v: string;
}

interface DelimNode {
  k: 'd';
  ch: string;
  n: number;
  orig: number;
  open: boolean;
  close: boolean;
}

interface BracketNode {
  k: 'b';
  image: boolean;
  active: boolean;
  /** Source index just after the opening bracket. */
  pos: number;
}

type Node = HtmlNode | DelimNode | BracketNode;

const PUNCT = /[\p{P}\p{S}]/u;
const WS = /\s/u;

const RE_PLAIN = /[^\\`*_~![\]<&\nhHwW]+/y;
const RE_AUTOLINK = /<([a-zA-Z][a-zA-Z0-9+.-]{1,31}:[^\s<>]*)>/y;
const RE_EMAIL =
  /<([a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*)>/y;
const RE_TAG =
  /<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[a-zA-Z_:][a-zA-Z0-9_.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>/y;
const RE_COMMENT = /<!--[\s\S]*?-->/y;
const RE_ENTITY = /&(?:#[xX][0-9a-fA-F]{1,6}|#\d{1,7}|[a-zA-Z][a-zA-Z0-9]{1,31});/y;
const RE_URL = /(?:https?:\/\/|www\.)[^\s<]*/iy;

function sticky(re: RegExp, src: string, at: number): RegExpExecArray | null {
  re.lastIndex = at;
  return re.exec(src);
}

function stringify(node: Node): string {
  switch (node.k) {
    case 'h':
      return node.v;
    case 'd':
      return node.ch.repeat(node.n);
    case 'b':
      return node.image ? '![' : '[';
  }
}

function attr(s: string): string {
  return escapeHtml(s.replace(/ /g, '%20'));
}

/** CommonMark "process emphasis", limited to nodes after index `bottom`. */
function processEmphasis(nodes: Node[], bottom: number): void {
  let ci = bottom + 1;
  while (ci < nodes.length) {
    const closer = nodes[ci]!;
    if (closer.k !== 'd' || !closer.close || closer.n === 0) {
      ci++;
      continue;
    }
    let found = -1;
    for (let oi = ci - 1; oi > bottom; oi--) {
      const o = nodes[oi]!;
      if (o.k !== 'd' || o.ch !== closer.ch || !o.open || o.n === 0) continue;
      if (closer.ch === '~') {
        if (o.n === closer.n) {
          found = oi;
          break;
        }
        continue;
      }
      const oddMatch =
        (o.close || closer.open) && (o.orig + closer.orig) % 3 === 0 && !(o.orig % 3 === 0 && closer.orig % 3 === 0);
      if (!oddMatch) {
        found = oi;
        break;
      }
    }
    if (found < 0) {
      ci++;
      continue;
    }
    const opener = nodes[found] as DelimNode;
    const use = closer.ch === '~' ? closer.n : opener.n >= 2 && closer.n >= 2 ? 2 : 1;
    const tag = closer.ch === '~' ? 'del' : use === 2 ? 'strong' : 'em';
    opener.n -= use;
    closer.n -= use;
    for (let k = found + 1; k < ci; k++) {
      const x = nodes[k]!;
      if (x.k === 'd') nodes[k] = { k: 'h', v: x.ch.repeat(x.n) };
    }
    nodes.splice(ci, 0, { k: 'h', v: `</${tag}>` });
    nodes.splice(found + 1, 0, { k: 'h', v: `<${tag}>` });
    ci += 2;
  }
}

function skipSpace(src: string, p: number): number {
  let newline = false;
  while (p < src.length) {
    const c = src[p];
    if (c === ' ' || c === '\t') p++;
    else if (c === '\n' && !newline) {
      newline = true;
      p++;
    } else break;
  }
  return p;
}

interface LinkTail {
  href: string;
  title?: string | undefined;
  end: number;
}

function parseInlineDestination(src: string, pos: number): LinkTail | null {
  let p = skipSpace(src, pos + 1);
  let href: string;
  if (src[p] === '<') {
    let e = p + 1;
    while (e < src.length && src[e] !== '>') {
      if (src[e] === '\n' || src[e] === '<') return null;
      if (src[e] === '\\') e++;
      e++;
    }
    if (e >= src.length) return null;
    href = src.slice(p + 1, e);
    p = e + 1;
  } else {
    const start = p;
    let depth = 0;
    while (p < src.length) {
      const c = src[p]!;
      if (c === '\\' && ESCAPABLE.test(src[p + 1] ?? '')) {
        p += 2;
        continue;
      }
      if (c <= ' ') break;
      if (c === '(') depth++;
      else if (c === ')') {
        if (depth === 0) break;
        depth--;
      }
      p++;
    }
    if (depth !== 0) return null;
    href = src.slice(start, p);
  }
  const beforeTitle = p;
  p = skipSpace(src, p);
  let title: string | undefined;
  const q = src[p];
  if (p > beforeTitle && (q === '"' || q === "'" || q === '(')) {
    const close = q === '(' ? ')' : q;
    let e = p + 1;
    while (e < src.length && src[e] !== close) {
      if (src[e] === '\\') e++;
      e++;
    }
    if (e >= src.length) return null;
    title = unescapeMarkdown(src.slice(p + 1, e));
    p = skipSpace(src, e + 1);
  }
  if (src[p] !== ')') return null;
  return { href: unescapeMarkdown(href), title, end: p + 1 };
}

function parseLinkTail(src: string, pos: number, label: string, refs: Refs): LinkTail | null {
  if (src[pos] === '(') {
    const inline = parseInlineDestination(src, pos);
    if (inline) return inline;
  }
  if (src[pos] === '[') {
    const e = src.indexOf(']', pos + 1);
    if (e >= 0) {
      const ref = src.slice(pos + 1, e);
      const def = refs.get(normalizeLabel(ref || label));
      if (def) return { ...def, end: e + 1 };
      if (ref.trim()) return null;
    }
  }
  const def = refs.get(normalizeLabel(label));
  return def ? { ...def, end: pos } : null;
}

function trimUrl(url: string): string {
  for (;;) {
    const last = url[url.length - 1];
    if (last && '?!.,:*_~\'"'.includes(last)) url = url.slice(0, -1);
    else if (last === ')' && url.split('(').length < url.split(')').length) url = url.slice(0, -1);
    else if (last === ';' && /&[a-zA-Z0-9]+;$/.test(url)) url = url.replace(/&[a-zA-Z0-9]+;$/, '');
    else return url;
  }
}

export function renderInline(src: string, refs: Refs): string {
  const nodes: Node[] = [];
  const brackets: number[] = [];
  let text = '';
  const flush = () => {
    if (text) {
      nodes.push({ k: 'h', v: text });
      text = '';
    }
  };
  const emit = (v: string) => {
    flush();
    nodes.push({ k: 'h', v });
  };

  const n = src.length;
  let i = 0;
  while (i < n) {
    const plain = sticky(RE_PLAIN, src, i);
    if (plain) {
      text += escapeHtml(plain[0]);
      i += plain[0].length;
      continue;
    }
    const c = src[i]!;
    switch (c) {
      case '\\': {
        const next = src[i + 1];
        if (next === '\n') {
          emit('<br />\n');
          i += 2;
        } else if (next !== undefined && ESCAPABLE.test(next)) {
          text += escapeHtml(next);
          i += 2;
        } else {
          text += '\\';
          i++;
        }
        continue;
      }
      case '`': {
        let j = i;
        while (src[j] === '`') j++;
        const len = j - i;
        let found = -1;
        for (let k = j; k < n; ) {
          const s = src.indexOf('`', k);
          if (s < 0) break;
          let e = s;
          while (src[e] === '`') e++;
          if (e - s === len) {
            found = s;
            break;
          }
          k = e;
        }
        if (found < 0) {
          text += src.slice(i, j);
          i = j;
          continue;
        }
        let code = src.slice(j, found).replace(/\n/g, ' ');
        if (code.length >= 2 && code[0] === ' ' && code[code.length - 1] === ' ' && /[^ ]/.test(code)) {
          code = code.slice(1, -1);
        }
        emit(`<code>${escapeHtml(code)}</code>`);
        i = found + len;
        continue;
      }
      case '*':
      case '_':
      case '~': {
        let j = i;
        while (src[j] === c) j++;
        const len = j - i;
        if (c === '~' && len > 2) {
          text += src.slice(i, j);
          i = j;
          continue;
        }
        const before = i === 0 ? ' ' : src[i - 1]!;
        const after = j >= n ? ' ' : src[j]!;
        const wsB = WS.test(before);
        const wsA = WS.test(after);
        const pB = PUNCT.test(before);
        const pA = PUNCT.test(after);
        const left = !wsA && (!pA || wsB || pB);
        const right = !wsB && (!pB || wsA || pA);
        const open = c === '_' ? left && (!right || pB) : left;
        const close = c === '_' ? right && (!left || pA) : right;
        flush();
        nodes.push({ k: 'd', ch: c, n: len, orig: len, open, close });
        i = j;
        continue;
      }
      case '!':
        if (src[i + 1] === '[') {
          flush();
          brackets.push(nodes.length);
          nodes.push({ k: 'b', image: true, active: true, pos: i + 2 });
          i += 2;
        } else {
          text += '!';
          i++;
        }
        continue;
      case '[':
        flush();
        brackets.push(nodes.length);
        nodes.push({ k: 'b', image: false, active: true, pos: i + 1 });
        i++;
        continue;
      case ']': {
        const bi = brackets.pop();
        const opener = bi === undefined ? undefined : (nodes[bi] as BracketNode);
        const tail = opener?.active ? parseLinkTail(src, i + 1, src.slice(opener.pos, i), refs) : null;
        if (bi === undefined || !opener || !tail) {
          text += ']';
          i++;
          continue;
        }
        flush();
        processEmphasis(nodes, bi);
        const inner = nodes.splice(bi + 1).map(stringify).join('');
        nodes.pop();
        const title = tail.title ? ` title="${escapeHtml(tail.title)}"` : '';
        if (opener.image) {
          nodes.push({ k: 'h', v: `<img src="${attr(tail.href)}" alt="${stripTags(inner)}"${title} />` });
        } else {
          nodes.push({ k: 'h', v: `<a href="${attr(tail.href)}"${title}>${inner}</a>` });
          for (const b of brackets) {
            const o = nodes[b];
            if (o?.k === 'b' && !o.image) o.active = false;
          }
        }
        i = tail.end;
        continue;
      }
      case '<': {
        let m: RegExpExecArray | null;
        if ((m = sticky(RE_AUTOLINK, src, i))) {
          emit(`<a href="${attr(m[1]!)}">${escapeHtml(m[1]!)}</a>`);
        } else if ((m = sticky(RE_EMAIL, src, i))) {
          emit(`<a href="mailto:${attr(m[1]!)}">${escapeHtml(m[1]!)}</a>`);
        } else if ((m = sticky(RE_TAG, src, i)) || (m = sticky(RE_COMMENT, src, i))) {
          emit(m[0]);
        } else {
          text += '&lt;';
          i++;
          continue;
        }
        i += m[0].length;
        continue;
      }
      case '&': {
        const m = sticky(RE_ENTITY, src, i);
        if (m) {
          text += m[0];
          i += m[0].length;
        } else {
          text += '&amp;';
          i++;
        }
        continue;
      }
      case '\n': {
        let s = i;
        while (s > 0 && src[s - 1] === ' ') s--;
        text = text.replace(/ +$/, '');
        emit(i - s >= 2 ? '<br />\n' : '\n');
        i++;
        while (src[i] === ' ') i++;
        continue;
      }
      default: {
        // h, H, w, W: possible GFM bare URL.
        const prev = i === 0 ? ' ' : src[i - 1]!;
        const m = brackets.length === 0 && /[\s*_~(]/.test(prev) ? sticky(RE_URL, src, i) : null;
        const url = m ? trimUrl(m[0]) : '';
        if (url && /^(?:https?:\/\/[^\s/?#.]+|www\.[^\s/?#]+\.)/i.test(url)) {
          const href = /^www\./i.test(url) ? `http://${url}` : url;
          emit(`<a href="${attr(href)}">${escapeHtml(url)}</a>`);
          i += url.length;
        } else {
          text += c;
          i++;
        }
      }
    }
  }
  flush();
  processEmphasis(nodes, -1);
  return nodes.map(stringify).join('');
}
