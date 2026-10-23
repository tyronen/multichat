import { fromMarkdown } from "mdast-util-from-markdown";

// Remark's math syntax uses dollars. Normalize the other common model delimiters
// only outside code, raw HTML, and link destinations; use Markdown's parser so
// nested/list fences and variable-length code spans keep their original text.
export function normalizeMathDelimiters(source: string): string {
  if (!/\\[([]/.test(source)) return source;
  const ranges: { start: number; end: number }[] = [];
  function protect(
    node: ReturnType<typeof fromMarkdown> | ReturnType<typeof fromMarkdown>["children"][number],
  ) {
    if (
      [
        "code",
        "inlineCode",
        "html",
        "definition",
        "link",
        "image",
        "linkReference",
        "imageReference",
      ].includes(node.type)
    ) {
      const start = node.position?.start.offset,
        end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) ranges.push({ start, end });
      return;
    }
    if ("children" in node) for (const child of node.children) protect(child);
  }
  protect(fromMarkdown(source));
  function normalize(text: string) {
    return text.replace(
      /\\\\|\\\(([\s\S]*?)\\\)|\\\[([\s\S]*?)\\\]/g,
      (match, inline: string | undefined, display: string | undefined) => {
        if (inline !== undefined) return "$" + inline + "$";
        if (display !== undefined) return "\n\n$$\n" + display.trim() + "\n$$\n\n";
        return match;
      },
    );
  }
  let result = "",
    cursor = 0;
  for (const { start, end } of ranges) {
    result += normalize(source.slice(cursor, start)) + source.slice(start, end);
    cursor = end;
  }
  return result + normalize(source.slice(cursor));
}
