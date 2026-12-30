import { fromMarkdown } from "mdast-util-from-markdown";
import { toString } from "mdast-util-to-string";
import type { Nodes } from "mdast";
import { SECTION_CHARS, sections } from "./schema.js";

const vague =
  /^(other|others|misc|miscellaneous|general|info|information|notes|note|lain-lain|lainnya|lain lain|umum|informasi|catatan)$/i;
const reference =
  /(?<![\p{L}\p{N}_])(?:as above|see above|as mentioned above|as described above|see below|seperti di atas|lihat di atas|tersebut di atas|disebutkan di atas|dijelaskan di atas|lihat di bawah)(?![\p{L}\p{N}_])/iu;

function refersElsewhere(node: Nodes): boolean {
  if (node.type === "code") return false;
  if (node.type === "paragraph" || node.type === "heading")
    return reference.test(toString(node).replace(/\s+/g, " "));
  return "children" in node && node.children.some(refersElsewhere);
}

function hasContent(node: Nodes): boolean {
  if (node.type === "image" || node.type === "imageReference") return true;
  if ("children" in node) return node.children.some(hasContent);
  return node.type !== "definition" && !!toString(node).trim();
}

export type ArticleIssue = {
  key: string;
  value: string;
  heading?: { index: number; text: string };
  path: string;
};

function checks(md: string): ArticleIssue[] {
  const parts = sections(md),
    issues: ArticleIssue[] = [],
    paths: string[] = [],
    outlines: {
      depth: number;
      refers: boolean;
      content: boolean;
      path: string;
    }[] = [{ depth: 0, refers: false, content: false, path: "[]" }];
  // Use the same top-level headings as sections(), with the parsed depth and body nodes.
  for (const node of fromMarkdown(md).children) {
    if (node.type === "heading") {
      paths.length = node.depth - 1;
      paths.push(toString(node).toLowerCase());
      outlines.push({
        depth: node.depth,
        refers: false,
        content: false,
        path: JSON.stringify(paths.filter((p) => p !== undefined)),
      });
    } else {
      const part = outlines.at(-1)!;
      part.refers ||= refersElsewhere(node);
      part.content ||= hasContent(node);
    }
  }
  const noHeadings =
      outlines.length === 1 && (parts[0]?.body_md.length ?? 0) > 600,
    counts = new Map<string, number>();
  for (const { path } of outlines.slice(1))
    counts.set(path, (counts.get(path) ?? 0) + 1);
  let index = 0;
  for (const part of parts) {
    const heading = part.anchor
        ? { index: index++, text: part.heading }
        : undefined,
      { depth, refers, content, path } = outlines[index]!,
      add = (
        key: string,
        value = heading ? heading.text : "The introduction",
      ) => issues.push({ key, value, heading, path });
    if (noHeadings)
      add(
        "This article has {n} characters and no headings. Consider adding headings to make answers easier to find.",
        String(part.body_md.length),
      );
    else if (part.body_md.length > SECTION_CHARS)
      add(
        heading
          ? 'Section "{n}" is long. Chat may only read part of it. Consider splitting it.'
          : "{n} is long. Chat may only read part of it. Consider splitting it.",
      );
    if (
      heading &&
      vague.test(
        heading.text
          .trim()
          .replace(
            /^(?:\(?\d+(?:\.\d+)*\s*[.)\-:]?\s+|\(?\d+(?:\.\d+)*[.)\-:]\s*)/,
            "",
          )
          .replace(/[\p{P}\s]+$/u, ""),
      )
    )
      add(
        'The heading "{n}" is broad. A more specific heading can make answers easier to find.',
      );
    if (refers)
      add(
        heading
          ? 'Section "{n}" refers elsewhere. It may be read on its own, so consider including the needed details here.'
          : "{n} refers elsewhere. It may be read on its own, so consider including the needed details here.",
      );
    if (heading && !content && (outlines[index + 1]?.depth ?? 0) <= depth)
      add(
        'Section "{n}" is empty. Consider adding details or removing the heading.',
      );
    if (heading && (counts.get(path) ?? 0) > 1) {
      add(
        'The heading "{n}" is repeated in the same part of the article. Different headings can make answers easier to find.',
        part.heading_path,
      );
      counts.delete(path);
    }
  }
  return issues;
}

export function articleIssues(md: string, published?: string): ArticleIssue[] {
  const issues = checks(md);
  if (published === undefined || !issues.length) return issues;
  const existing = new Map<string, number>(),
    identity = (issue: ArticleIssue) => JSON.stringify([issue.key, issue.path]);
  for (const issue of checks(published)) {
    const id = identity(issue);
    existing.set(id, (existing.get(id) ?? 0) + 1);
  }
  return issues.filter((issue) => {
    const id = identity(issue),
      count = existing.get(id) ?? 0;
    if (!count) return true;
    existing.set(id, count - 1);
    return false;
  });
}
