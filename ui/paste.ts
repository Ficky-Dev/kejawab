import { unified } from "unified";
import parse from "remark-parse";
import gfm from "remark-gfm";
import type { Nodes } from "mdast";

export const parser = unified().use(parse).use(gfm);
export const missing =
  "[Image could not be pasted. Paste a screenshot of it here instead.]";
export const missingId =
  "[Gambar gagal ditempel. Tempel tangkapan layar sebagai gantinya di sini.]";
const local = (url: string) => /^\/api\/images\/[\w-]+(?:\.[\w-]+)*$/.test(url);

function inspect(md: string) {
  const definitions = new Map<string, string>(),
    references: string[] = [],
    urls: string[] = [];
  let message = false;
  function visit(n: Nodes) {
    if (n.type === "definition" && !definitions.has(n.identifier))
      definitions.set(n.identifier, n.url);
    if (n.type === "imageReference") references.push(n.identifier);
    if (n.type === "image") urls.push(n.url);
    if (
      n.type === "text" &&
      (n.value.includes(missing) || n.value.includes(missingId))
    )
      message = true;
    if ("children" in n) n.children.forEach(visit);
  }
  visit(parser.parse(md));
  for (const ref of references) urls.push(definitions.get(ref) ?? "");
  return { message, urls: urls.filter((url) => !local(url)) };
}
export function brokenImages(md: string, original = "") {
  const { message, urls } = inspect(md);
  if (message || !urls.length) return message;
  const allowed = new Map<string, number>();
  for (const url of inspect(original).urls)
    allowed.set(url, (allowed.get(url) ?? 0) + 1);
  return urls.some((url) => {
    const count = allowed.get(url) ?? 0;
    allowed.set(url, count - 1);
    return !count;
  });
}

const max = 5 * 1024 * 1024;
// Only top-level hex within each pict is payload. Nested groups can hold
// metadata such as blipuid; Word also emits a second nonshppict rendering.
export function pictures(rtf: string) {
  const result: (File | undefined)[] = [];
  let depth = 0,
    skip = 0,
    pict = 0,
    type = "",
    hex = "";
  for (const [token] of rtf.matchAll(/\\(?:[a-z]+-?\d* ?|.)|[{}]|[^{}\\]+/gi)) {
    if (token === "{") depth++;
    else if (token === "}") {
      if (depth === skip) skip = 0;
      if (depth === pict && pict) {
        if (type) {
          let file: File | undefined;
          if (
            hex.length &&
            hex.length <= max * 2 &&
            hex.length % 2 === 0 &&
            /^[\da-f]+$/i.test(hex)
          ) {
            const bytes = new Uint8Array(hex.length / 2);
            for (let i = 0; i < bytes.length; i++)
              bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
            file = new File([bytes], `image.${type}`, {
              type: "image/" + type,
            });
          }
          result.push(file);
        }
        pict = 0;
        type = hex = "";
      }
      if (--depth < 0) return [];
    } else if (/^\\bin\d/.test(token)) return [];
    else if (!skip) {
      if (token.trim() === "\\nonshppict") skip = depth;
      else if (token.trim() === "\\pict") pict = depth;
      else if (pict && depth === pict) {
        if (token.trim() === "\\pngblip") type = "png";
        else if (token.trim() === "\\jpegblip") type = "jpeg";
        else if (!token.startsWith("\\")) hex += token.replace(/\s/g, "");
      }
    }
  }
  return depth ? [] : result;
}
function dataFile(src: string) {
  const match = /^data:image\/(png|jpeg|webp|gif);base64,/i.exec(src);
  if (!match) return;
  try {
    const data = src.slice(match[0].length).replace(/\s/g, "");
    if (data.length > 4 * Math.ceil(max / 3)) return;
    return new File(
      [Uint8Array.from(atob(data), (c) => c.charCodeAt(0))],
      "image." + match[1],
      { type: "image/" + match[1] },
    );
  } catch {
    return;
  }
}

export function rewrite(data: DataTransfer, message: string) {
  const html = data.getData("text/html");
  const files = Array.from(data.files).filter((f) =>
    f.type.startsWith("image/"),
  );
  if (!/<(?:img|v:imagedata)\b/i.test(html) && (html || !files.length)) return;
  // Template content is inert even in browsers that load images inside DOMParser documents.
  const template = document.createElement("template");
  template.innerHTML = html || "<img>".repeat(files.length);
  // Word normally supplies a downlevel <img> fallback. Use conditional
  // VML only when there are no fallback images to duplicate.
  if (!template.content.querySelector("img")) {
    const walker = document.createTreeWalker(
      template.content,
      NodeFilter.SHOW_COMMENT,
    );
    const comments: Comment[] = [];
    while (walker.nextNode()) comments.push(walker.currentNode as Comment);
    for (const comment of comments) {
      if (!/^\[if\b[^\]]*\]>[\s\S]*<v:imagedata\b/i.test(comment.data))
        continue;
      const vml = document.createElement("template");
      vml.innerHTML = comment.data;
      comment.replaceWith(...vml.content.querySelectorAll("v\\:imagedata"));
    }
  }
  for (const vml of template.content.querySelectorAll("v\\:imagedata")) {
    const img = template.content.ownerDocument.createElement("img");
    img.setAttribute("src", vml.getAttribute("src") ?? "");
    vml.replaceWith(img);
  }
  // Source line breaks beside blocks would otherwise become blank paragraphs.
  for (const block of template.content.querySelectorAll(
    "p,div,h1,h2,h3,h4,h5,h6,ul,ol,li,table,blockquote,pre",
  ))
    for (const next of [block.previousSibling, block.nextSibling])
      if (next instanceof Text && !/[^ \t\r\n]/.test(next.data)) next.remove();
  const images = Array.from(template.content.querySelectorAll("img"));
  if (!images.length) return;
  // Copying from an article on this site yields absolute URLs.
  const sources = images.map((img) => {
    const src = img.getAttribute("src")?.trim() ?? "";
    return src.startsWith(location.origin + "/")
      ? src.slice(location.origin.length)
      : src;
  });
  const count = sources.filter((src) => /^file:\/\//i.test(src)).length;
  const rtf = count ? pictures(data.getData("text/rtf")) : [];
  const jobs = new Map<string, File>();
  let index = 0;
  images.forEach((img, i) => {
    const src = sources[i];
    img.removeAttribute("data-type");
    img.removeAttribute("srcset");
    if (local(src)) return img.setAttribute("src", src);
    const embedded =
      /^file:\/\//i.test(src) && count === rtf.length
        ? rtf[index++]
        : undefined;
    const file = !html
      ? files[i]
      : (dataFile(src) ??
        (images.length === 1 && files.length === 1 ? files[0] : embedded));
    if (!file || file.size > max) return img.replaceWith(` ${message} `);
    const key =
      "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=#" +
      crypto.getRandomValues(new Uint32Array(4)).join("-");
    img.setAttribute("src", key);
    jobs.set(key, file);
  });
  return { content: template.content, jobs };
}
