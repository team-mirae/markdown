export const WELCOME = `# Welcome to Markdown

A fast, private Markdown editor that runs entirely in your browser.

- **Nothing is uploaded.** Documents are saved in this browser's \`localStorage\` as you type.
- **Drop files to import.** Drag \`.md\` or \`.txt\` files anywhere onto the page, or press **Open**.
- **Take it with you.** Download as \`.md\`, as a standalone \`.html\` page, or print to PDF.

> [!TIP]
> Keyboard: **⌘/Ctrl+B** bold, **⌘/Ctrl+I** italic, **⌘/Ctrl+K** link, **⌘/Ctrl+E** code,
> **Tab** to indent, **⌘/Ctrl+/** to switch views, **⌘/Ctrl+⇧S** to download.

## What renders

GitHub-flavored Markdown: *emphasis*, **strong**, ~~strikethrough~~, \`inline code\`,
[links](https://commonmark.org), and autolinks like https://example.com.

### Task lists

- [x] Write a parser with zero dependencies
- [x] Keep everything local
- [ ] Click a checkbox in the preview to toggle it in the source

### Tables

| Feature        | Supported | Notes                     |
| :------------- | :-------: | ------------------------: |
| Tables         |    yes    |          with alignment   |
| Raw HTML       |    yes    |   sanitized, allowlisted  |
| Scripts        |    no     |      never executed       |

### Code

\`\`\`ts
function greet(name: string): string {
  return \`Hello, \${name}!\`;
}
\`\`\`

### Quotes and alerts

> Markdown is intended to be as easy-to-read and easy-to-write as is feasible.

> [!NOTE]
> Alerts work too: NOTE, TIP, IMPORTANT, WARNING and CAUTION.

<details>
<summary>Raw HTML, safely</summary>

Allowed tags such as \`<details>\`, \`<kbd>\` and \`<sub>\` render. Anything risky is removed.
Press <kbd>Ctrl</kbd> + <kbd>C</kbd> to copy. H<sub>2</sub>O, E = mc<sup>2</sup>.

</details>

---

Delete this document whenever you like; it comes back only if you have no documents at all.
`;
