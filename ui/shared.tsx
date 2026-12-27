import React from "react";
import { imageAlt, localPicture } from "../src/core/pictures.js";
import Markdown from "react-markdown";
import gfm from "remark-gfm";
import { parser } from "./paste.js";
import { sections } from "../src/core/schema.js";

export const tree = (md: string) =>
  JSON.stringify(parser.parse(md), (key, v) =>
    ["position", "spread"].includes(key) ? undefined : v,
  );
export function plain(md: string) {
  function text(n: any): string {
    return n.children
      ? n.children
          .map(text)
          .join(
            n.type === "paragraph" ||
              n.type === "strong" ||
              n.type === "emphasis" ||
              n.type === "link"
              ? ""
              : " ",
          )
      : (n.value ?? "");
  }
  return text(parser.parse(md)).trim();
}
// Keep offsets in the original nodes so emphasis and links survive marking.
export function highlight(
  article: HTMLElement,
  heading: HTMLElement | null,
  quote: string,
) {
  const nodes: { node: Text; offset: number }[] = [];
  let source = "";
  for (
    let el =
      heading?.nextElementSibling ??
      (!heading ? article.firstElementChild : null);
    el && !/^H[1-6]$/.test(el.tagName);
    el = el.nextElementSibling
  ) {
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let previous: Element | null = null;
    while (walk.nextNode()) {
      const node = walk.currentNode as Text;
      const block = node.parentElement?.closest("li,p,td,th,pre") ?? el;
      if (previous !== block || node.previousSibling?.nodeName === "BR")
        source += " ";
      previous = block;
      nodes.push({ node, offset: source.length });
      source += node.data;
    }
  }
  const needle = plain(quote)
    .trim()
    .split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  const match = needle && new RegExp(needle).exec(source);
  if (!match) {
    if (!heading) return article;
    const mark = document.createElement("mark");
    mark.append(...heading.childNodes);
    heading.append(mark);
    return heading;
  }
  let first;
  for (const { node, offset } of nodes) {
    const start = match.index - offset,
      end = start + match[0].length;
    const size = node.length;
    if (start < size && end > 0 && size) {
      const range = document.createRange();
      range.setStart(node, Math.max(0, start));
      range.setEnd(node, Math.min(size, end));
      const mark = document.createElement("mark");
      range.surroundContents(mark);
      first ??= mark;
    }
  }
  return first;
}
export function Render({
  body,
  widget,
}: {
  body: string;
  widget?: {
    picture: (url: string) => boolean;
    link: (href: string, children: React.ReactNode) => React.ReactElement;
  };
}) {
  const picture = widget?.picture ?? localPicture;
  const anchors = sections(body).filter((x) => x.anchor);
  return (
    <Markdown
      remarkPlugins={[
        gfm,
        () => (root) => {
          let i = 0;
          for (const node of root.children)
            if (node.type === "heading")
              node.data = { hProperties: { id: anchors[i++]?.anchor } };
        },
      ]}
      components={{
        ...(widget && {
          a: ({ href, children }: React.ComponentProps<"a">) =>
            widget.link(href ?? "", children),
        }),
        p: ({ node, children }) => {
          const only = node?.children.length === 1 && node.children[0];
          if (
            only &&
            only.type === "element" &&
            only.tagName === "img" &&
            picture(String(only.properties.src)) &&
            String(only.properties.title ?? "").trim()
          )
            return (
              <figure>
                <img
                  src={String(only.properties.src)}
                  alt={String(only.properties.title).trim()}
                />
                <figcaption>{String(only.properties.title)}</figcaption>
              </figure>
            );
          return <p>{children}</p>;
        },
        img: ({ src, alt, title }) =>
          typeof src === "string" && picture(src) ? (
            <span>
              <img src={src} alt={imageAlt(alt, title)} title={title} />
              {title?.trim() && <small> {title}</small>}
            </span>
          ) : (
            <span>{imageAlt(alt, title)}</span>
          ),
      }}
    >
      {body}
    </Markdown>
  );
}
