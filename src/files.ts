/** Local file import/export. Files are read with the File API and written with Blob URLs; nothing leaves the browser. */

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;

const MARKDOWN_EXT = /\.(md|markdown|mdown|mkdn?|mkd|mdwn|mdtxt|mdtext|mdx|rmd|txt|text)$/i;

export const ACCEPT = '.md,.markdown,.mdown,.mkdn,.mkd,.mdwn,.mdtxt,.mdtext,.mdx,.rmd,.txt,.text,text/markdown,text/plain';

export function looksLikeText(file: File): boolean {
  return MARKDOWN_EXT.test(file.name) || file.type.startsWith('text/') || file.type === '';
}

export function baseName(fileName: string): string {
  return fileName.replace(MARKDOWN_EXT, '') || fileName;
}

export interface ImportedFile {
  name: string;
  content: string;
}

export interface ImportResult {
  files: ImportedFile[];
  skipped: string[];
}

export async function readFiles(list: Iterable<File>): Promise<ImportResult> {
  const files: ImportedFile[] = [];
  const skipped: string[] = [];
  for (const file of list) {
    if (!looksLikeText(file) || file.size > MAX_IMPORT_BYTES) {
      skipped.push(file.name);
      continue;
    }
    let content = await file.text();
    // Reject binaries that slipped through without a type.
    if (content.slice(0, 4096).includes('\u0000')) {
      skipped.push(file.name);
      continue;
    }
    if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);
    files.push({ name: baseName(file.name), content: content.replace(/\r\n?/g, '\n') });
  }
  return { files, skipped };
}

export function safeFileName(title: string, ext: string): string {
  const base =
    title
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'untitled';
  return `${base}.${ext}`;
}

export function downloadText(fileName: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function previewCss(): string {
  const rules: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }
    for (const rule of Array.from(list)) {
      const text = rule.cssText;
      if (text.includes('.markdown-body') || text.startsWith(':root') || text.includes('[data-theme')) rules.push(text);
    }
  }
  return rules.join('\n');
}

function escapeText(s: string): string {
  return s.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
}

/** A standalone HTML document of the rendered (already sanitized) preview. */
export function standaloneHtml(title: string, preview: HTMLElement): string {
  const clone = preview.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('input').forEach((i) => i.setAttribute('disabled', ''));
  clone.querySelectorAll('input:checked').forEach((i) => i.setAttribute('checked', ''));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeText(title)}</title>
<style>
${previewCss()}
body { margin: 0; background: var(--bg); color: var(--fg); }
.markdown-body { max-width: 860px; margin: 0 auto; padding: 48px 32px; }
</style>
</head>
<body>
<article class="markdown-body">
${clone.innerHTML}
</article>
</body>
</html>
`;
}
