import { forwardRef, type KeyboardEvent, type UIEvent } from 'react';

interface Props {
  value: string;
  wrap: boolean;
  onChange: (value: string) => void;
  onScroll: (e: UIEvent<HTMLTextAreaElement>) => void;
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const RE_LIST_ITEM = /^(\s*)((?:[*+-]|(\d{1,9})([.)]))[ \t]+)(\[[ xX]\][ \t]+)?/;

/**
 * Replaces [start, end) through execCommand so the browser keeps native undo/redo.
 * Falls back to setRangeText where insertText is unsupported.
 */
function replaceRange(ta: HTMLTextAreaElement, start: number, end: number, text: string, selStart?: number, selEnd?: number) {
  ta.focus();
  ta.setSelectionRange(start, end);
  const ok = text ? document.execCommand('insertText', false, text) : document.execCommand('delete');
  if (!ok) {
    ta.setRangeText(text, start, end, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (selStart !== undefined) ta.setSelectionRange(selStart, selEnd ?? selStart);
}

function lineStart(value: string, pos: number): number {
  return value.lastIndexOf('\n', pos - 1) + 1;
}

function lineEnd(value: string, pos: number): number {
  const e = value.indexOf('\n', pos);
  return e < 0 ? value.length : e;
}

function wrapSelection(ta: HTMLTextAreaElement, before: string, after = before, placeholder = 'text') {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  const selected = value.slice(s, e);
  if (selected && value.slice(s - before.length, s) === before && value.slice(e, e + after.length) === after) {
    replaceRange(ta, s - before.length, e + after.length, selected, s - before.length, e - before.length);
    return;
  }
  const inner = selected || placeholder;
  replaceRange(ta, s, e, before + inner + after, s + before.length, s + before.length + inner.length);
}

function indent(ta: HTMLTextAreaElement, outdent: boolean) {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  if (!outdent && s === e) {
    replaceRange(ta, s, e, '  ');
    return;
  }
  const from = lineStart(value, s);
  const to = lineEnd(value, e > s && value[e - 1] === '\n' ? e - 1 : e);
  const lines = value.slice(from, to).split('\n');
  const changed = lines.map((l) => (outdent ? l.replace(/^( {1,2}|\t)/, '') : `  ${l}`));
  const delta0 = changed[0]!.length - lines[0]!.length;
  const text = changed.join('\n');
  replaceRange(ta, from, to, text, Math.max(from, s + delta0), e + (text.length - (to - from)));
}

function continueList(ta: HTMLTextAreaElement): boolean {
  const { selectionStart: s, selectionEnd: e, value } = ta;
  if (s !== e) return false;
  const from = lineStart(value, s);
  const line = value.slice(from, s);
  const m = RE_LIST_ITEM.exec(line);
  if (!m) return false;
  if (line.length === m[0].length && lineEnd(value, s) === s) {
    // Enter on an empty item ends the list.
    replaceRange(ta, from, s, '', from);
    return true;
  }
  const [, lead, marker, num, delim, task] = m;
  const next = num ? `${parseInt(num, 10) + 1}${delim}${marker!.slice(num.length + 1)}` : marker!;
  const insert = `\n${lead}${next}${task ? '[ ] ' : ''}`;
  replaceRange(ta, s, e, insert, s + insert.length);
  return true;
}

export const Editor = forwardRef<HTMLTextAreaElement, Props>(function Editor({ value, wrap, onChange, onScroll }, ref) {
  const onKeyDown = (ev: KeyboardEvent<HTMLTextAreaElement>) => {
    const ta = ev.currentTarget;
    const mod = isMac ? ev.metaKey : ev.ctrlKey;
    if (ev.key === 'Tab' && !mod && !ev.altKey) {
      ev.preventDefault();
      indent(ta, ev.shiftKey);
    } else if (ev.key === 'Enter' && !mod && !ev.shiftKey && !ev.altKey && !ev.nativeEvent.isComposing) {
      if (continueList(ta)) ev.preventDefault();
    } else if (mod && !ev.altKey && !ev.shiftKey) {
      const k = ev.key.toLowerCase();
      if (k === 'b') wrapSelection(ta, '**');
      else if (k === 'i') wrapSelection(ta, '*');
      else if (k === 'e') wrapSelection(ta, '`', '`', 'code');
      else if (k === 'k') {
        const { selectionStart: s, selectionEnd: e, value: v } = ta;
        const label = v.slice(s, e) || 'link';
        const text = `[${label}](https://)`;
        const urlAt = s + label.length + 3;
        replaceRange(ta, s, e, text, urlAt, urlAt + 8);
      } else return;
      ev.preventDefault();
    } else if (mod && ev.shiftKey && ev.key.toLowerCase() === 'x') {
      ev.preventDefault();
      wrapSelection(ta, '~~');
    }
  };

  return (
    <textarea
      ref={ref}
      className={`editor${wrap ? '' : ' nowrap'}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      onScroll={onScroll}
      spellCheck
      autoCapitalize="off"
      autoComplete="off"
      autoCorrect="off"
      placeholder="Write Markdown here, or drop a .md file anywhere on the page…"
      aria-label="Markdown source"
    />
  );
});
