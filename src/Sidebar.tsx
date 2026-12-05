import { useState, type FormEvent } from 'react';
import { IconPlus, IconTrash } from './icons.js';
import type { DocMeta } from './storage.js';

interface Props {
  docs: DocMeta[];
  activeId: string;
  usedBytes: number;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
  onRename: (id: string, name: string) => void;
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

function ago(ts: number): string {
  const s = (ts - Date.now()) / 1000;
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['week', 604800],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
  ];
  for (const [unit, secs] of units) if (Math.abs(s) >= secs) return rtf.format(Math.round(s / secs), unit);
  return 'just now';
}

export function displayTitle(d: DocMeta): string {
  return d.name || d.title || 'Untitled';
}

function formatBytes(n: number): string {
  return n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1048576).toFixed(1)} MB`;
}

export function Sidebar({ docs, activeId, usedBytes, onSelect, onNew, onDelete, onRename }: Props) {
  const [filter, setFilter] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const q = filter.trim().toLowerCase();
  const shown = [...docs]
    .sort((a, b) => b.updated - a.updated)
    .filter((d) => !q || displayTitle(d).toLowerCase().includes(q));

  const submit = (e: FormEvent<HTMLFormElement>, id: string) => {
    e.preventDefault();
    const name = new FormData(e.currentTarget).get('name');
    onRename(id, typeof name === 'string' ? name.trim() : '');
    setEditing(null);
  };

  return (
    <aside className="sidebar" aria-label="Documents">
      <div className="sidebar-head">
        <input
          className="filter"
          type="search"
          placeholder="Filter documents"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Filter documents"
        />
        <button className="icon-btn" onClick={onNew} title="New document" aria-label="New document">
          <IconPlus />
        </button>
      </div>
      <ul className="doc-list">
        {shown.map((d) => (
          <li key={d.id} className={d.id === activeId ? 'active' : undefined}>
            {editing === d.id ? (
              <form onSubmit={(e) => submit(e, d.id)} className="rename">
                <input
                  name="name"
                  defaultValue={displayTitle(d)}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onBlur={(e) => e.currentTarget.form?.requestSubmit()}
                  onKeyDown={(e) => e.key === 'Escape' && setEditing(null)}
                  aria-label="Document name"
                />
              </form>
            ) : (
              <button
                className="doc"
                onClick={() => onSelect(d.id)}
                onDoubleClick={() => setEditing(d.id)}
                title="Double-click to rename"
              >
                <span className="doc-title">{displayTitle(d)}</span>
                <span className="doc-meta">
                  {ago(d.updated)} · {formatBytes(d.size)}
                </span>
              </button>
            )}
            <button className="icon-btn del" onClick={() => onDelete(d.id)} title="Delete" aria-label={`Delete ${displayTitle(d)}`}>
              <IconTrash />
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="empty">No matches</li>}
      </ul>
      <div className="sidebar-foot">
        <span title="Documents are stored only in this browser's localStorage">
          {docs.length} doc{docs.length === 1 ? '' : 's'} · {formatBytes(usedBytes)} in this browser
        </span>
      </div>
    </aside>
  );
}
