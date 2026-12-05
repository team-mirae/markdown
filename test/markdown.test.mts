import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { Script } from 'node:vm';
import { foldEnv, stripJs } from '../scripts/build.mts';

// Tests run against the compiled output in .build (npm test builds first).
const require = createRequire(import.meta.url);
const app = join(import.meta.dirname, '..', '.build', 'app', 'markdown');
const { markdownToHtml } = require(join(app, 'block.js')) as { markdownToHtml: (s: string, token?: string) => string };
const { safeUrl } = require(join(app, 'sanitize.js')) as { safeUrl: (u: string, k: 'href' | 'src') => string | null };

const md = (s: string) => markdownToHtml(s).trim();

test('headings', () => {
  assert.equal(md('# Hello *world*'), '<h1 id="hello-world">Hello <em>world</em></h1>');
  assert.equal(md('## Title ##'), '<h2 id="title">Title</h2>');
  assert.equal(md('Setext\n==='), '<h1 id="setext">Setext</h1>');
  assert.equal(md('# A\n# A'), '<h1 id="a">A</h1>\n<h1 id="a-1">A</h1>');
  assert.equal(md('#nope'), '<p>#nope</p>');
});

test('emphasis', () => {
  assert.equal(md('*a* **b** ***c*** ~~d~~'), '<p><em>a</em> <strong>b</strong> <em><strong>c</strong></em> <del>d</del></p>');
  assert.equal(md('snake_case_word'), '<p>snake_case_word</p>');
  assert.equal(md('**a *b* c**'), '<p><strong>a <em>b</em> c</strong></p>');
  assert.equal(md('2 * 3 * 4'), '<p>2 * 3 * 4</p>');
  assert.equal(md('\\*not\\*'), '<p>*not*</p>');
});

test('code', () => {
  assert.equal(md('`a <b>`'), '<p><code>a &lt;b&gt;</code></p>');
  assert.equal(md('``a ` b``'), '<p><code>a ` b</code></p>');
  assert.equal(md('```js\nlet a = 1 < 2;\n```'), '<pre><code class="language-js">let a = 1 &lt; 2;\n</code></pre>');
  assert.equal(md('    indented\n    code'), '<pre><code>indented\ncode\n</code></pre>');
  assert.equal(md('~~~\n# not heading\n~~~'), '<pre><code># not heading\n</code></pre>');
});

test('links and images', () => {
  assert.equal(md('[a](http://x.com "T")'), '<p><a href="http://x.com" title="T">a</a></p>');
  assert.equal(md('![alt *x*](i.png)'), '<p><img src="i.png" alt="alt x" /></p>');
  assert.equal(md('[ref]\n\n[ref]: /url'), '<p><a href="/url">ref</a></p>');
  assert.equal(md('[x][r]\n\n[R]: <a b> "t"'), '<p><a href="a%20b" title="t">x</a></p>');
  assert.equal(md('see https://example.com/a_(b).'), '<p>see <a href="https://example.com/a_(b)">https://example.com/a_(b)</a>.</p>');
  assert.equal(md('<https://a.b>'), '<p><a href="https://a.b">https://a.b</a></p>');
  assert.equal(md('[not a link]'), '<p>[not a link]</p>');
  assert.equal(md('[a [b](c) d](e)'), '<p>[a <a href="c">b</a> d](e)</p>');
});

test('lists', () => {
  assert.equal(md('- a\n- b'), '<ul>\n<li>a\n</li>\n<li>b\n</li>\n</ul>');
  assert.equal(md('- a\n\n- b'), '<ul>\n<li><p>a</p>\n</li>\n<li><p>b</p>\n</li>\n</ul>');
  assert.equal(md('3. a\n4. b'), '<ol start="3">\n<li>a\n</li>\n<li>b\n</li>\n</ol>');
  assert.equal(md('- a\n  - b'), '<ul>\n<li>a\n<ul>\n<li>b\n</li>\n</ul>\n</li>\n</ul>');
  assert.equal(md('- a\nlazy'), '<ul>\n<li>a\nlazy\n</li>\n</ul>');
  assert.match(md('- [x] done\n- [ ] todo'), /class="contains-task-list".*checked.*todo/s);
  assert.match(markdownToHtml('- [ ] t', 'tok'), /data-task="tok:0:0"/);
  assert.match(markdownToHtml('x\n\n> - [ ] t', 'tok'), /data-task="tok:2:0"/);
});

test('blocks', () => {
  assert.equal(md('> quote\ncontinued'), '<blockquote>\n<p>quote\ncontinued</p>\n</blockquote>');
  assert.equal(md('***'), '<hr />');
  assert.match(md('> [!WARNING]\n> careful'), /markdown-alert-warning.*Warning.*careful/s);
  assert.equal(md('a  \nb'), '<p>a<br />\nb</p>');
  assert.equal(md('<div>\n*raw*\n</div>'), '<div>\n*raw*\n</div>');
});

test('tables', () => {
  const html = md('| a | b |\n|:-|-:|\n| 1 | 2 \\| 3 |');
  assert.match(html, /<th align="left">a<\/th><th align="right">b<\/th>/);
  assert.match(html, /<td align="right">2 \| 3<\/td>/);
  assert.equal(md('a | b\nnot a table'), '<p>a | b\nnot a table</p>');
});

test('escaping', () => {
  assert.equal(md('a < b & c > "d"'), '<p>a &lt; b &amp; c &gt; &quot;d&quot;</p>');
  assert.equal(md('&copy; &#169;'), '<p>&copy; &#169;</p>');
});

test('safeUrl blocks script schemes', () => {
  assert.equal(safeUrl('javascript:alert(1)', 'href'), null);
  assert.equal(safeUrl(' JaVa\tScRiPt:alert(1)', 'href'), null);
  assert.equal(safeUrl('vbscript:x', 'href'), null);
  assert.equal(safeUrl('data:text/html,<script>', 'href'), null);
  assert.equal(safeUrl('data:image/png;base64,AAAA', 'src'), 'data:image/png;base64,AAAA');
  assert.equal(safeUrl('data:image/png;base64,AAAA', 'href'), null);
  assert.equal(safeUrl('https://a.b/c', 'href'), 'https://a.b/c');
  assert.equal(safeUrl('#frag', 'href'), '#frag');
  assert.equal(safeUrl('mailto:a@b.c', 'href'), 'mailto:a@b.c');
});

test('pathological input stays fast', () => {
  const start = performance.now();
  markdownToHtml('*a '.repeat(3000) + '\n\n' + '['.repeat(5000) + '\n\n' + '> '.repeat(200) + 'x');
  assert.ok(performance.now() - start < 2000);
});

test('build: env folding keeps only production branches', () => {
  const src = `if (process.env.NODE_ENV === 'production') { module.exports = require('./p.js'); } else { module.exports = require('./d.js'); }`;
  assert.equal(foldEnv(src).trim(), "module.exports = require('./p.js');");
  assert.equal(foldEnv(`if (process.env.NODE_ENV !== "production") { throw 1 }\nok()`).trim(), 'ok()');
});

test('build: stripJs keeps strings, templates and regexes intact', () => {
  const src = `
    // comment
    var a = "  // not a comment  ", b = '/* nor this */';   /* gone */
    var re = /[/*]  x\\/ /g, d = 4 / 2 / 1;
    var t = \`  \${ {a: 1}.a }  \${ \`\${"x"}\` } // kept \`;
    /*! keep me */
    return_ = a
    ++d
  `;
  const out = stripJs(src);
  new Script(out);
  assert.ok(out.includes('"  // not a comment  "'));
  assert.ok(out.includes("'/* nor this */'"));
  assert.ok(out.includes('/[/*]  x\\/ /g'));
  assert.ok(out.includes('`  ${ {a: 1}.a }  ${ `${"x"}` } // kept `'));
  assert.ok(out.includes('/*! keep me */'));
  assert.ok(!out.includes('gone'));
  assert.ok(out.includes('return_ = a\n++d'));
});
