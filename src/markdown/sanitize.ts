import { createElement, Fragment, type ReactNode } from 'react';

/**
 * Turns rendered (untrusted) HTML into React elements through a strict allowlist.
 *
 * The HTML is parsed with DOMParser, which builds an inert document: no scripts run and no
 * resources load. Only allowlisted elements and attributes are copied into React elements;
 * everything else is unwrapped (unknown tags) or dropped with its content (dangerous tags).
 * URLs are restricted to safe schemes. React itself never receives raw HTML.
 */

const ALLOWED_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'blockquote', 'br', 'caption', 'center', 'cite', 'code', 'col', 'colgroup',
  'dd', 'del', 'details', 'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5',
  'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'picture', 'pre', 'q', 'rp', 'rt', 'ruby', 's',
  'samp', 'section', 'small', 'span', 'strike', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td',
  'tfoot', 'th', 'thead', 'time', 'tr', 'tt', 'u', 'ul', 'var', 'wbr',
]);

/** Removed together with everything inside them. */
const DROPPED_TAGS = new Set([
  'applet', 'audio', 'base', 'button', 'canvas', 'dialog', 'embed', 'form', 'frame', 'frameset', 'head',
  'iframe', 'input', 'link', 'math', 'meta', 'noembed', 'noframes', 'noscript', 'object', 'option', 'param',
  'plaintext', 'portal', 'script', 'select', 'source', 'style', 'svg', 'template', 'textarea', 'title', 'track',
  'video', 'xmp',
]);

const VOID_TAGS = new Set(['br', 'col', 'hr', 'img', 'wbr']);
const TABLE_TAGS = new Set(['table', 'thead', 'tbody', 'tfoot', 'tr', 'colgroup']);

const GLOBAL_ATTRS = new Set(['id', 'title', 'lang', 'dir', 'class']);
const TAG_ATTRS: Record<string, readonly string[]> = {
  a: ['href', 'name'],
  img: ['src', 'alt', 'width', 'height', 'align'],
  ol: ['start', 'reversed', 'type'],
  li: ['value'],
  td: ['align', 'colspan', 'rowspan'],
  th: ['align', 'colspan', 'rowspan', 'scope'],
  col: ['span', 'align'],
  colgroup: ['span'],
  table: ['align'],
  tr: ['align'],
  details: ['open'],
  time: ['datetime'],
  q: ['cite'],
  blockquote: ['cite'],
  del: ['cite', 'datetime'],
  ins: ['cite', 'datetime'],
  p: ['align'],
  div: ['align'],
  h1: ['align'],
  h2: ['align'],
  h3: ['align'],
  h4: ['align'],
  h5: ['align'],
  h6: ['align'],
};

const REACT_PROP: Record<string, string> = {
  class: 'className',
  colspan: 'colSpan',
  rowspan: 'rowSpan',
  datetime: 'dateTime',
};

const BOOLEAN_ATTRS = new Set(['open', 'reversed']);

/** Class names the preview stylesheet understands; anything else is stripped. */
const SAFE_CLASS = /^(?:language-[\w+#.-]+|task-list-item|contains-task-list|markdown-alert(?:-title|-note|-tip|-important|-warning|-caution)?)$/;

const SAFE_IMAGE_DATA = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]/i;

export function safeUrl(raw: string, kind: 'href' | 'src'): string | null {
  // Browsers ignore ASCII whitespace and control characters inside schemes ("java\tscript:").
  const url = raw.replace(/[\u0000- \u007f]/g, '');
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined) return raw.trim(); // relative URL or fragment
  if (scheme === 'http' || scheme === 'https') return raw.trim();
  if (kind === 'href' && (scheme === 'mailto' || scheme === 'tel')) return raw.trim();
  if (kind === 'src' && SAFE_IMAGE_DATA.test(url)) return url;
  return null;
}

export interface ConvertOptions {
  /** Secret embedded in task checkboxes by markdownToHtml. */
  taskToken: string;
  onTaskToggle: (line: number) => void;
}

function convertChildren(parent: Node, opts: ConvertOptions): ReactNode[] {
  const out: ReactNode[] = [];
  const inTable = parent instanceof Element && TABLE_TAGS.has(parent.localName);
  for (const child of Array.from(parent.childNodes)) {
    if (inTable && child.nodeType === Node.TEXT_NODE && !child.textContent?.trim()) continue;
    const r = convert(child, opts);
    if (r !== null) out.push(r);
  }
  return out;
}

function convertCheckbox(el: Element, opts: ConvertOptions): ReactNode {
  const [token, line] = (el.getAttribute('data-task') ?? '').split(':');
  if (el.getAttribute('type') !== 'checkbox' || !opts.taskToken || token !== opts.taskToken) return null;
  const lineNo = Number(line);
  return createElement('input', {
    type: 'checkbox',
    className: 'task-checkbox',
    checked: el.hasAttribute('checked'),
    onChange: () => opts.onTaskToggle(lineNo),
    'aria-label': 'Toggle task',
  });
}

function convert(node: Node, opts: ConvertOptions): ReactNode {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const el = node as Element;
  const tag = el.localName;

  if (tag === 'input') return convertCheckbox(el, opts);
  if (DROPPED_TAGS.has(tag)) return null;
  if (!ALLOWED_TAGS.has(tag)) return createElement(Fragment, null, ...convertChildren(el, opts));

  const props: Record<string, unknown> = {};
  const allowed = TAG_ATTRS[tag] ?? [];
  for (const { name, value } of Array.from(el.attributes)) {
    if (!GLOBAL_ATTRS.has(name) && !allowed.includes(name)) continue;
    if (name === 'href' || name === 'src') {
      const url = safeUrl(value, name);
      if (url !== null) props[name] = url;
      continue;
    }
    if (name === 'class') {
      const cls = value.split(/\s+/).filter((c) => SAFE_CLASS.test(c));
      if (cls.length) props.className = cls.join(' ');
      continue;
    }
    props[REACT_PROP[name] ?? name] = BOOLEAN_ATTRS.has(name) ? true : value;
  }

  if (tag === 'a' && typeof props.href === 'string' && !props.href.startsWith('#')) {
    props.target = '_blank';
    props.rel = 'noopener noreferrer';
  }
  if (tag === 'img') {
    if (typeof props.src !== 'string') return (props.alt as string | undefined) ?? null;
    props.loading = 'lazy';
    props.decoding = 'async';
    props.referrerPolicy = 'no-referrer';
  }

  if (VOID_TAGS.has(tag)) return createElement(tag, props);
  return createElement(tag, props, ...convertChildren(el, opts));
}

/** Parses untrusted HTML and returns sanitized React children. */
export function htmlToReact(html: string, opts: ConvertOptions): ReactNode {
  const doc = new DOMParser().parseFromString(`<!DOCTYPE html><body>${html}`, 'text/html');
  return createElement(Fragment, null, ...convertChildren(doc.body, opts));
}
