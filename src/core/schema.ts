import { z } from "zod";
import { fromMarkdown } from "mdast-util-from-markdown";
import { toString } from "mdast-util-to-string";
import Slugger from "github-slugger";
export const slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  text = z.string().trim().min(1),
  tags = z.array(text).max(40),
  id = z.coerce.number().int().positive();
export const doc = z.strictObject({
  slug,
  project: slug,
  title: text,
  body_md: z.string().min(1),
  tags: tags.default([]),
  owner: text.optional(),
  effective_date: z.iso.date().optional(),
});
export const draft = doc.extend({ note: z.string().default("") });
export const edit = z
  .strictObject({
    slug,
    base_version: z.number().int().nonnegative(),
    body_md: z.string().min(1).optional(),
    edits: z
      .array(z.strictObject({ find: z.string().min(1), replace: z.string() }))
      .min(1)
      .optional(),
    note: z.string().default(""),
  })
  .refine(
    (x) => !!x.body_md !== !!x.edits,
    "Provide body_md or edits, not both",
  );
export const search = z.strictObject({
  query: text,
  project: slug.optional(),
  tags: tags.default([]),
  limit: id.max(100).default(10),
});
export const SECTION_CHARS = 2000;
export function sections(md: string, source = false) {
  const slugger = new Slugger(),
    path: string[] = [];
  let headingStart = 0,
    start = 0,
    heading = "",
    anchor = "";
  const out = [] as {
    anchor: string;
    heading: string;
    heading_path: string;
    body_md: string;
    headingSource?: string;
  }[];
  function flush(end: number) {
    const body_md = md.slice(start, end).trim();
    if (anchor || body_md)
      out.push({
        anchor,
        heading,
        heading_path: path.filter(Boolean).join(" > "),
        ...(source ? { headingSource: md.slice(headingStart, start) } : {}),
        body_md,
      });
  }
  for (const node of fromMarkdown(md).children) {
    if (node.type !== "heading") continue;
    flush(node.position!.start.offset!);
    headingStart = node.position!.start.offset!;
    start = node.position!.end.offset!;
    heading = toString(node);
    anchor = slugger.slug(heading) || slugger.slug("section");
    path.length = node.depth - 1;
    path.push(heading);
  }
  flush(md.length);
  return out;
}
