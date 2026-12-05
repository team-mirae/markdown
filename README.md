# Markdown

A private Markdown editor with live preview: **[markdown.teammirae.com](https://markdown.teammirae.com)**

- **Local only.** Documents are saved in your browser's `localStorage` as you type. There is no server, no account and no upload; the site's Content Security Policy sets `connect-src 'none'`, so the page cannot send your text anywhere even by mistake.
- **Drag in to import.** Drop one or more `.md` / `.txt` files anywhere on the page (or press **Open**, `⌘/Ctrl+O`). Each opens as a new document.
- **Export.** Download as `.md`, as a standalone `.html` page, or print to PDF.
- **GitHub-flavored Markdown.** Tables with alignment, task lists (click to toggle), strikethrough, autolinks, alerts (`> [!NOTE]`), and sanitized raw HTML such as `<details>`, `<kbd>` and `<sub>`.
- **Works offline** after the first visit (service worker caches the app shell).
- Multiple documents, filter and rename, split / write / preview views, scroll sync, light and dark themes, cross-tab sync.

## Keyboard

| Shortcut | Action |
| --- | --- |
| `⌘/Ctrl+B`, `I`, `E`, `K` | Bold, italic, inline code, link |
| `⌘/Ctrl+Shift+X` | Strikethrough |
| `Tab` / `Shift+Tab` | Indent / outdent |
| `Enter` in a list | Continue the list (empty item ends it) |
| `⌘/Ctrl+/` | Cycle Write / Split / Preview |
| `⌘/Ctrl+S` | Save now (it autosaves anyway) |
| `⌘/Ctrl+Shift+S` | Download `.md` |
| `⌘/Ctrl+O` | Open files |

## How it is built

React and TypeScript, and nothing else: no bundler, no Markdown library, no sanitizer library.

- `src/markdown/` is a from-scratch CommonMark + GFM parser (block pass, then inline pass with the CommonMark delimiter algorithm).
- `src/markdown/sanitize.ts` parses the rendered HTML with `DOMParser` (inert: no scripts, no loads) and rebuilds it as React elements through a tag/attribute/URL allowlist. Raw HTML never reaches `innerHTML`.
- `scripts/build.mts` runs `tsc`, then bundles the CommonJS output with React's production builds using Node's module resolver, folds `process.env.NODE_ENV`, strips comments and whitespace, and writes content-hashed assets to `dist/`.

```sh
npm install
npm run dev        # http://localhost:5173, rebuilds on change
npm test           # parser, sanitizer and build tests (node:test)
npm run typecheck
npm run build      # dist/
```

Requires Node 24 or newer (the build scripts are TypeScript run directly by Node).

## License

[CC0 1.0](LICENSE): public domain dedication. React is MIT licensed.
