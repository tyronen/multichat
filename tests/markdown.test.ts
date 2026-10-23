import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown } from "../components/markdown";
import { normalizeMathDelimiters } from "../lib/markdown-math";

const render = (children: string) => renderToStaticMarkup(createElement(Markdown, { children }));

test("inline and display maths render for dollar and LaTeX delimiters", () => {
  const html = render(String.raw`Inline $x^2$ and \(\frac{1}{2}\).

$$
\sum_{n=1}^\infty \frac{1}{n^2}
$$

\[E = mc^2\]`);
  assert.equal((html.match(/class="katex"/g) ?? []).length, 4);
  assert.equal((html.match(/class="katex-display"/g) ?? []).length, 2);
  assert.match(html, /<math /); // Accessible MathML accompanies the visual output.
  assert.doesNotMatch(html, /katex-error/);
});

test("code, escaped delimiters, links, and unfinished maths stay literal", () => {
  for (const source of [
    String.raw`Use \(x^2`,
    String.raw`Use \\(x^2\\)`,
    "`\\(x^2\\)` and `` $x$ ` \\[y\\] ``",
    "```latex\n\\[x^2\\]\n$x$\n```",
    "> ~~~latex\n> \\(x\\)\n> ~~~",
    "    \\[x\\]",
    String.raw`[example](https://example.com/\(x\))`,
  ])
    assert.equal(normalizeMathDelimiters(source), source);
  const html = render("`$x$`\n\n```latex\n\\[x^2\\]\n```");
  assert.doesNotMatch(html, /class="katex"/);
  assert.match(html, /<code>\$x\$<\/code>/);
  assert.doesNotThrow(() => render(String.raw`Still streaming $\frac{1}{`));
  assert.match(render(String.raw`Now complete $\frac{1}{2}$`), /class="katex"/);
});

test("invalid maths falls back without breaking the rest of the answer", () => {
  const html = render(String.raw`Before $\frac{1}{$ after **still here**.`);
  assert.match(html, /katex-error/);
  assert.match(html, /<strong>still here<\/strong>/);
  assert.match(html, /\\frac/);
});

test("maths retains HTML, image and link restrictions and GFM rendering", () => {
  const html = render(String.raw`<img src="https://example.com/raw.png">

![example](https://example.com/image.png)

[link](https://example.com)

~~removed~~ and $\href{https://example.com/math}{x}$ and $\includegraphics{https://example.com/math.png}$

| a | b |
| - | - |
| 1 | 2 |`);
  assert.doesNotMatch(html, /<img|<script/);
  assert.match(html, /\[Image omitted: example\]/);
  assert.match(html, /target="_blank" rel="noopener noreferrer"/);
  assert.equal((html.match(/<a /g) ?? []).length, 1);
  assert.match(html, /<del>removed<\/del>/);
  assert.match(html, /<table>/);
});
