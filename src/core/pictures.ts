import { fromMarkdown } from "mdast-util-from-markdown";
import Slugger from "github-slugger";
import { toString } from "mdast-util-to-string";

const label = String.raw`\b(?:gambar|foto|diagrams?|figures?|fig\.|pictures?|images?|photos?)\s*`;
const number = String.raw`(\d+(?:\.\d+)*[a-z]?)(?!\w|\.\d)`;
const captionNumber = new RegExp("^" + label + number, "i");
const otherDoc =
  /^\s+(?:pada|di|dalam|dari|in|of|from)\s+(?:the\s+)?(?:sop|dokumen|document|article|artikel)\b(?!\s+ini\b)/i;
export function references(text: string) {
  const out = new Set<string>();
  const first = new RegExp(label + number, "gi");
  const next = new RegExp(
    String.raw`\s*(-|–|—|,\s*(?:dan|and)?|dan|and|&)\s*` + number,
    "iy",
  );
  let match;
  while ((match = first.exec(text))) {
    const ids = [match[1]!.toLowerCase()];
    next.lastIndex = first.lastIndex;
    let part;
    while ((part = next.exec(text))) {
      const id = part[2]!.toLowerCase(),
        start = Number(ids.at(-1));
      if (
        /[-–—]/.test(part[1]!) &&
        Number.isInteger(start) &&
        Number.isSafeInteger(+id) &&
        +id - start <= 10
      )
        for (let i = start + 1; i < +id; i++) ids.push(String(i));
      ids.push(id);
      first.lastIndex = next.lastIndex;
    }
    if (!otherDoc.test(text.slice(first.lastIndex)))
      for (const id of ids) out.add(id);
  }
  return out;
}
export function imageAlt(alt?: string | null, title?: string | null) {
  const value = alt?.trim() || "";
  return title?.trim() || (/^\d+(?:\.\d+)?$/.test(value) ? "" : value);
}
export const localPicture = (src: string) =>
  /^\/api\/images\/[\w-][\w.-]*$/.test(src);
type Picture = {
  src: string;
  caption: string;
  alt: string;
  anchor: string;
  id?: string;
};
function scan(
  md: string | ReturnType<typeof fromMarkdown>,
  image?: (src: string, caption: string) => void,
) {
  function visit(node: any): string {
    if (node.type === "image" && localPicture(node.url))
      image?.(node.url, imageAlt(node.alt, node.title));
    if (node.type === "text") return node.value;
    return (
      node.children
        ?.map(visit)
        .join(
          ["root", "list", "listItem", "blockquote"].includes(node.type)
            ? "\n"
            : "",
        ) ?? " "
    );
  }
  return references(visit(typeof md === "string" ? fromMarkdown(md) : md));
}
export function pictureIndex(md: string) {
  const pictures: Picture[] = [],
    named = new Map<string, Picture[]>(),
    mentions = new Map<string, Set<string>>();
  const slugger = new Slugger();
  let anchor = "";
  for (const node of fromMarkdown(md).children) {
    if (node.type === "heading")
      anchor = slugger.slug(toString(node)) || slugger.slug("section");
    const ids = scan({ type: "root", children: [node] }, (src, caption) => {
      const id = captionNumber.exec(caption)?.[1]?.toLowerCase();
      const pic = { src, caption, alt: caption, anchor, id };
      pictures.push(pic);
      if (id) {
        const group = named.get(id) ?? [];
        if (!group.some((p) => p.src === src)) group.push(pic);
        named.set(id, group);
      }
    });
    const all = mentions.get(anchor) ?? new Set<string>();
    for (const id of ids) all.add(id);
    mentions.set(anchor, all);
  }
  return { pictures, named, mentions };
}
export function pictureIssues(md: string) {
  const { pictures, named, mentions } = pictureIndex(md);
  const issues: { key: string; value: string; src?: string }[] = [];
  const empty = pictures.filter((p) => !p.caption);
  if (empty.length)
    issues.push({
      key:
        empty.length === 1
          ? "1 picture has no caption"
          : "{n} pictures have no caption",
      value: String(empty.length),
      src: empty[0]!.src,
    });
  for (const id of new Set([...mentions.values()].flatMap((ids) => [...ids])))
    if (!named.has(id))
      issues.push({
        key: "The text mentions Picture {n}, but no picture has that caption",
        value: id,
      });
  for (const [id, group] of named)
    if (group.length > 1)
      issues.push({
        key:
          group.length === 2
            ? "Two pictures are both named Picture {n}"
            : "Several pictures are named Picture {n}",
        value: id,
        src: group[0]!.src,
      });
  return issues;
}
type Citation = {
  slug: string;
  version: number;
  anchor: string;
  quote: string;
  pictures?: (Picture & { slug: string })[];
  morePictures?: boolean;
};
export function attachPictures(
  points: { text: string; citations: Citation[] }[],
  load: (slug: string, version: number) => ReturnType<typeof pictureIndex>,
) {
  const seen = new Set<string>();
  const candidates: { priority: number; c: Citation; pic: Picture }[] = [];
  for (const point of points)
    for (const c of point.citations) {
      const { pictures, named, mentions } = load(c.slug, c.version);
      const section = mentions.get(c.anchor);
      if (!section) continue;
      const direct = new Set([...scan(c.quote), ...scan(point.text)]);
      // A named picture must not appear beside unrelated ones from its section.
      for (const [priority, ids] of (direct.size
        ? [direct]
        : [[], section]
      ).entries())
        for (const id of ids) {
          const group = named.get(id);
          if (group?.length === 1)
            candidates.push({ priority, c, pic: group[0]! });
        }
      if (direct.size) continue;
      for (const pic of pictures)
        if (
          pic.anchor === c.anchor &&
          (!pic.id || named.get(pic.id)?.length === 1)
        )
          candidates.push({ priority: 2, c, pic });
    }
  for (const { c, pic } of candidates.sort((a, b) => a.priority - b.priority)) {
    if (seen.has(pic.src)) continue;
    seen.add(pic.src);
    if (seen.size > 3) c.morePictures = true;
    else (c.pictures ??= []).push({ ...pic, slug: c.slug });
  }
}
