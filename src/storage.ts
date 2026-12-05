/**
 * Everything lives in this browser's localStorage. Nothing is ever sent anywhere.
 *
 *   md:index        DocMeta[] (small, rewritten on every save)
 *   md:doc:<id>     raw Markdown of one document
 *   md:active       id of the open document
 *   md:prefs        UI preferences
 */

export interface DocMeta {
  id: string;
  /** Explicit name (from an imported file or a rename); empty means "derive from content". */
  name: string;
  /** Derived title, cached so the sidebar can render without loading every document. */
  title: string;
  updated: number;
  size: number;
}

export type View = 'edit' | 'split' | 'preview';
export type Theme = 'system' | 'light' | 'dark';

export interface Prefs {
  view: View;
  theme: Theme;
  sidebar: boolean;
  syncScroll: boolean;
  wrap: boolean;
}

export const INDEX_KEY = 'md:index';
export const DOC_PREFIX = 'md:doc:';
const ACTIVE_KEY = 'md:active';
const PREFS_KEY = 'md:prefs';

const DEFAULT_PREFS: Prefs = { view: 'split', theme: 'system', sidebar: true, syncScroll: true, wrap: true };

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/** Returns false when the write failed (quota exceeded or storage disabled). */
function write(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function newId(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

export function loadIndex(): DocMeta[] {
  const list = read<unknown>(INDEX_KEY, []);
  if (!Array.isArray(list)) return [];
  return list.filter(
    (d): d is DocMeta => !!d && typeof d === 'object' && typeof (d as DocMeta).id === 'string',
  );
}

export function saveIndex(list: DocMeta[]): boolean {
  return write(INDEX_KEY, JSON.stringify(list));
}

export function loadDoc(id: string): string {
  try {
    return localStorage.getItem(DOC_PREFIX + id) ?? '';
  } catch {
    return '';
  }
}

export function saveDoc(id: string, content: string): boolean {
  return write(DOC_PREFIX + id, content);
}

export function removeDoc(id: string): void {
  try {
    localStorage.removeItem(DOC_PREFIX + id);
  } catch {
    /* ignore */
  }
}

export function loadActive(): string | null {
  try {
    return localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

export function saveActive(id: string): void {
  write(ACTIVE_KEY, id);
}

export function loadPrefs(): Prefs {
  return { ...DEFAULT_PREFS, ...read<Partial<Prefs>>(PREFS_KEY, {}) };
}

export function savePrefs(p: Prefs): void {
  write(PREFS_KEY, JSON.stringify(p));
}

/** Rough bytes used by this app (UTF-16 in most engines, so 2 bytes per code unit). */
export function storageUsed(): number {
  let total = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith('md:')) total += (key.length + (localStorage.getItem(key)?.length ?? 0)) * 2;
    }
  } catch {
    /* ignore */
  }
  return total;
}

export function deriveTitle(content: string): string {
  for (const line of content.split('\n', 50)) {
    const h = /^ {0,3}#{1,6}[ \t]+(.+?)[ \t#]*$/.exec(line);
    if (h) return clean(h[1]!);
  }
  const first = content.split('\n').find((l) => l.trim());
  return first ? clean(first) : '';
}

function clean(s: string): string {
  return s
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~>#]/g, '')
    .trim()
    .slice(0, 80);
}
