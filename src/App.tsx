import { useCallback, useEffect, useRef, useState, type UIEvent } from 'react';
import { flushSync } from 'react-dom';
import { Editor } from './Editor.js';
import { Preview } from './Preview.js';
import { displayTitle, Sidebar } from './Sidebar.js';
import { ACCEPT, downloadText, readFiles, safeFileName, standaloneHtml, type ImportedFile } from './files.js';
import { IconAuto, IconDownload, IconLogo, IconMoon, IconOpen, IconPrint, IconSidebar, IconSun } from './icons.js';
import {
  DOC_PREFIX,
  INDEX_KEY,
  deriveTitle,
  loadActive,
  loadDoc,
  loadIndex,
  loadPrefs,
  newId,
  removeDoc,
  saveActive,
  saveDoc,
  saveIndex,
  savePrefs,
  storageUsed,
  type DocMeta,
  type Prefs,
  type Theme,
  type View,
} from './storage.js';
import { WELCOME } from './welcome.js';

const SAVE_DELAY = 300;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const MOD = isMac ? '⌘' : 'Ctrl+';

function makeMeta(content: string, name = ''): DocMeta {
  return { id: newId(), name, title: deriveTitle(content), updated: Date.now(), size: content.length };
}

interface Initial {
  docs: DocMeta[];
  activeId: string;
  content: string;
}

function initialState(): Initial {
  let docs = loadIndex();
  if (docs.length === 0) {
    const meta = makeMeta(WELCOME);
    saveDoc(meta.id, WELCOME);
    docs = [meta];
    saveIndex(docs);
  }
  const stored = loadActive();
  const activeId = docs.some((d) => d.id === stored) ? stored! : [...docs].sort((a, b) => b.updated - a.updated)[0]!.id;
  return { docs, activeId, content: loadDoc(activeId) };
}

type SaveState = 'saved' | 'pending' | 'error';

export function App() {
  const [init] = useState(initialState);
  const [prefs, setPrefs] = useState<Prefs>(loadPrefs);
  const [docs, setDocsState] = useState<DocMeta[]>(init.docs);
  const [activeId, setActiveId] = useState(init.activeId);
  const [content, setContent] = useState(init.content);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [dragging, setDragging] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [usedBytes, setUsedBytes] = useState(storageUsed);
  /** Forces the preview to render (printing or exporting from the Write view). */
  const [forcePreview, setForcePreview] = useState(false);

  const docsRef = useRef(docs);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const pending = useRef<{ id: string; content: string } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const toastTimer = useRef<number | undefined>(undefined);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  const setDocs = useCallback((next: DocMeta[]) => {
    docsRef.current = next;
    setDocsState(next);
    if (!saveIndex(next)) setSaveState('error');
    setUsedBytes(storageUsed());
  }, []);

  // ---- persistence -------------------------------------------------------------------------

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const ok = saveDoc(p.id, p.content);
    setDocs(
      docsRef.current.map((d) =>
        d.id === p.id ? { ...d, title: deriveTitle(p.content), updated: Date.now(), size: p.content.length } : d,
      ),
    );
    setSaveState(ok ? 'saved' : 'error');
    if (!ok) notify('Browser storage is full. Download your work and delete old documents.');
  }, [notify, setDocs]);

  const edit = useCallback(
    (value: string) => {
      setContent(value);
      pending.current = { id: activeRef.current, content: value };
      setSaveState('pending');
      clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_DELAY);
    },
    [flush],
  );

  const open = useCallback(
    (id: string) => {
      flush();
      setActiveId(id);
      activeRef.current = id;
      saveActive(id);
      setContent(loadDoc(id));
      editorRef.current?.scrollTo(0, 0);
      previewRef.current?.scrollTo(0, 0);
    },
    [flush],
  );

  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onHide);
    };
  }, [flush]);

  // Keep other tabs of the app in sync.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.storageArea !== localStorage) return;
      if (e.key === INDEX_KEY) {
        const next = loadIndex();
        docsRef.current = next;
        setDocsState(next);
        if (!next.some((d) => d.id === activeRef.current) && next[0]) open(next[0].id);
      } else if (e.key === DOC_PREFIX + activeRef.current && !pending.current && e.newValue !== null) {
        setContent(e.newValue);
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [open]);

  // ---- preferences -------------------------------------------------------------------------

  const updatePrefs = useCallback((patch: Partial<Prefs>) => {
    setPrefs((p) => {
      const next = { ...p, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (prefs.theme === 'system') delete root.dataset.theme;
    else root.dataset.theme = prefs.theme;
  }, [prefs.theme]);

  // ---- documents ---------------------------------------------------------------------------

  const createDocs = useCallback(
    (files: ImportedFile[]) => {
      flush();
      const current = docsRef.current.find((d) => d.id === activeRef.current);
      const reuse = files.length === 1 && current && !loadDoc(current.id).trim() ? current : null;
      let next = docsRef.current;
      let last = '';
      for (const f of files) {
        const meta = reuse ? { ...reuse, name: f.name, title: deriveTitle(f.content), updated: Date.now(), size: f.content.length } : makeMeta(f.content, f.name);
        if (!saveDoc(meta.id, f.content)) {
          notify(`Not enough browser storage to import “${f.name}”.`);
          break;
        }
        next = reuse ? next.map((d) => (d.id === meta.id ? meta : d)) : [meta, ...next];
        last = meta.id;
      }
      setDocs(next);
      if (last) open(last);
      return last;
    },
    [flush, notify, open, setDocs],
  );

  const newDoc = useCallback(() => {
    createDocs([{ name: '', content: '' }]);
    requestAnimationFrame(() => editorRef.current?.focus());
  }, [createDocs]);

  const deleteDoc = useCallback(
    (id: string) => {
      const doc = docsRef.current.find((d) => d.id === id);
      if (!doc || !confirm(`Delete “${displayTitle(doc)}”? This cannot be undone.`)) return;
      if (pending.current?.id === id) pending.current = null;
      removeDoc(id);
      let rest = docsRef.current.filter((d) => d.id !== id);
      if (rest.length === 0) {
        const meta = makeMeta('');
        saveDoc(meta.id, '');
        rest = [meta];
      }
      setDocs(rest);
      if (id === activeRef.current) open([...rest].sort((a, b) => b.updated - a.updated)[0]!.id);
    },
    [open, setDocs],
  );

  const renameDoc = useCallback(
    (id: string, name: string) => setDocs(docsRef.current.map((d) => (d.id === id ? { ...d, name } : d))),
    [setDocs],
  );

  const importFiles = useCallback(
    async (list: FileList | File[]) => {
      const { files, skipped } = await readFiles(Array.from(list));
      const msgs: string[] = [];
      if (files.length) {
        createDocs(files);
        msgs.push(files.length === 1 ? `Imported “${files[0]!.name}”.` : `Imported ${files.length} files.`);
      }
      if (skipped.length) msgs.push(`Skipped ${skipped.join(', ')} (not text, or over 5 MB).`);
      if (msgs.length) notify(msgs.join(' '));
    },
    [createDocs, notify],
  );

  const toggleTask = useCallback(
    (line: number) => {
      const lines = content.split('\n');
      const l = lines[line];
      if (l === undefined) return;
      lines[line] = l.replace(/^((?:[ \t]*>)*[ \t]*(?:[*+-]|\d{1,9}[.)])[ \t]+)\[([ xX])\]/, (_, pre: string, mark: string) =>
        `${pre}[${mark === ' ' ? 'x' : ' '}]`,
      );
      edit(lines.join('\n'));
    },
    [content, edit],
  );

  const active = docs.find((d) => d.id === activeId);
  const title = active ? (active.name || deriveTitle(content) || 'Untitled') : 'Untitled';

  const downloadMd = useCallback(() => {
    downloadText(safeFileName(title, 'md'), content, 'text/markdown;charset=utf-8');
  }, [content, title]);

  const downloadHtml = useCallback(() => {
    let article = previewRef.current?.querySelector('article');
    if (!article) {
      flushSync(() => setForcePreview(true));
      article = previewRef.current?.querySelector('article');
      setForcePreview(false);
    }
    if (article) downloadText(safeFileName(title, 'html'), standaloneHtml(title, article), 'text/html;charset=utf-8');
  }, [title]);

  useEffect(() => {
    const before = () => flushSync(() => setForcePreview(true));
    const after = () => setForcePreview(false);
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  useEffect(() => {
    document.title = `${title} · Markdown`;
  }, [title]);

  // ---- drag and drop -----------------------------------------------------------------------

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setDragging(false);
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      if (e.dataTransfer?.files.length) void importFiles(e.dataTransfer.files);
    };
    window.addEventListener('dragenter', onEnter);
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragenter', onEnter);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [importFiles]);

  // ---- keyboard shortcuts ------------------------------------------------------------------

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 's' && !e.shiftKey) {
        e.preventDefault();
        flush();
        notify('Saved in this browser. Use Download to keep a file.');
      } else if (k === 's' && e.shiftKey) {
        e.preventDefault();
        downloadMd();
      } else if (k === 'o') {
        e.preventDefault();
        fileInput.current?.click();
      } else if (k === '/' || k === '\\') {
        e.preventDefault();
        const order: View[] = ['edit', 'split', 'preview'];
        updatePrefs({ view: order[(order.indexOf(prefs.view) + 1) % 3]! });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [downloadMd, flush, notify, prefs.view, updatePrefs]);

  // ---- scroll sync -------------------------------------------------------------------------

  const syncing = useRef<Element | null>(null);
  const syncFrom = useCallback(
    (from: HTMLElement, to: HTMLElement | null) => {
      if (!prefs.syncScroll || prefs.view !== 'split' || !to) return;
      if (syncing.current === from) {
        syncing.current = null;
        return;
      }
      const max = from.scrollHeight - from.clientHeight;
      const ratio = max > 0 ? from.scrollTop / max : 0;
      syncing.current = to;
      to.scrollTop = ratio * (to.scrollHeight - to.clientHeight);
    },
    [prefs.syncScroll, prefs.view],
  );
  const onEditorScroll = useCallback((e: UIEvent<HTMLElement>) => syncFrom(e.currentTarget, previewRef.current), [syncFrom]);
  const onPreviewScroll = useCallback((e: UIEvent<HTMLElement>) => syncFrom(e.currentTarget, editorRef.current), [syncFrom]);

  // ---- render ------------------------------------------------------------------------------

  const words = content.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0;
  const lines = content ? content.split('\n').length : 0;
  const nextTheme: Record<Theme, Theme> = { system: 'light', light: 'dark', dark: 'system' };

  return (
    <div className={`app view-${prefs.view}${prefs.sidebar ? ' with-sidebar' : ''}`}>
      <header className="topbar">
        <button
          className="icon-btn"
          onClick={() => updatePrefs({ sidebar: !prefs.sidebar })}
          title="Toggle documents"
          aria-label="Toggle documents"
          aria-pressed={prefs.sidebar}
        >
          <IconSidebar />
        </button>
        <div className="brand">
          <IconLogo />
          <span>Markdown</span>
        </div>
        <span className="doc-name" title={title}>
          {title}
        </span>
        <div className="spacer" />
        <div className="segmented" role="group" aria-label="View">
          {(['edit', 'split', 'preview'] as const).map((v) => (
            <button key={v} className={prefs.view === v ? 'on' : undefined} onClick={() => updatePrefs({ view: v })} aria-pressed={prefs.view === v} title={`${v[0]!.toUpperCase()}${v.slice(1)} (${MOD}/ to cycle)`}>
              {v === 'edit' ? 'Write' : v === 'split' ? 'Split' : 'Preview'}
            </button>
          ))}
        </div>
        <button className="btn" onClick={() => fileInput.current?.click()} title={`Open Markdown files (${MOD}O), or drop them anywhere`}>
          <IconOpen />
          <span>Open</span>
        </button>
        <details className="menu">
          <summary className="btn" title="Download">
            <IconDownload />
            <span>Download</span>
          </summary>
          <div className="menu-pop" onClick={(e) => (e.currentTarget.parentElement as HTMLDetailsElement).removeAttribute('open')}>
            <button onClick={downloadMd}>Markdown (.md) <kbd>{MOD}⇧S</kbd></button>
            <button onClick={downloadHtml}>HTML page (.html)</button>
            <button onClick={() => window.print()}>
              <IconPrint /> Print / PDF
            </button>
          </div>
        </details>
        <button
          className="icon-btn"
          onClick={() => updatePrefs({ theme: nextTheme[prefs.theme] })}
          title={`Theme: ${prefs.theme}`}
          aria-label={`Theme: ${prefs.theme}`}
        >
          {prefs.theme === 'light' ? <IconSun /> : prefs.theme === 'dark' ? <IconMoon /> : <IconAuto />}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void importFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </header>

      {prefs.sidebar && (
        <Sidebar
          docs={docs}
          activeId={activeId}
          usedBytes={usedBytes}
          onSelect={open}
          onNew={newDoc}
          onDelete={deleteDoc}
          onRename={renameDoc}
        />
      )}

      <main className="panes">
        {prefs.view !== 'preview' && <Editor ref={editorRef} value={content} wrap={prefs.wrap} onChange={edit} onScroll={onEditorScroll} />}
        {(prefs.view !== 'edit' || forcePreview) && <Preview ref={previewRef} source={content} onTaskToggle={toggleTask} onScroll={onPreviewScroll} />}
      </main>

      <footer className="statusbar">
        <span>{words.toLocaleString()} words</span>
        <span>{content.length.toLocaleString()} chars</span>
        <span>{lines.toLocaleString()} lines</span>
        <span>{Math.max(1, Math.round(words / 230))} min read</span>
        <div className="spacer" />
        <label className="check">
          <input type="checkbox" checked={prefs.syncScroll} onChange={(e) => updatePrefs({ syncScroll: e.target.checked })} />
          Sync scroll
        </label>
        <label className="check">
          <input type="checkbox" checked={prefs.wrap} onChange={(e) => updatePrefs({ wrap: e.target.checked })} />
          Wrap
        </label>
        <span className={`save save-${saveState}`} title="Documents never leave this browser">
          {saveState === 'saved' ? 'Saved locally' : saveState === 'pending' ? 'Saving…' : 'Not saved: storage full'}
        </span>
      </footer>

      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-card">
            <IconOpen />
            <strong>Drop to import</strong>
            <span>Markdown and text files open as new documents. They stay in this browser.</span>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
