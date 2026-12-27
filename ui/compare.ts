import { sections } from "../src/core/schema.js";
import { parser } from "./paste.js";
import { diffArrays } from "diff";
import { toString } from "mdast-util-to-string";
import type { Nodes } from "mdast";

type Part = ReturnType<typeof sections>[number];
export function compare(before: string, after: string) {
  const old = sections(before, true),
    next = sections(after, true),
    unused = new Set(old);
  const pairs = new Map<Part, Part>();
  // Reserve exact matches first, including duplicates whose suffix changed.
  for (const key of [
    (s: Part) => JSON.stringify([s.heading, s.body_md]),
    (s: Part) => s.anchor,
    (s: Part) => (s.anchor ? "body:" + s.body_md : "intro"),
  ]) {
    const pool = new Map<string, Part[]>();
    for (const x of [...unused].reverse()) {
      const k = key(x);
      if (!pool.has(k)) pool.set(k, []);
      pool.get(k)!.push(x);
    }
    for (const y of next)
      if (!pairs.has(y)) {
        const x = pool.get(key(y))?.pop();
        if (x) {
          pairs.set(y, x);
          unused.delete(x);
        }
      }
  }
  const order = old.filter((x) => !unused.has(x));
  let i = 0;
  const rows: { old?: Part; next?: Part; kind: string }[] = next.map((y) => {
    const x = pairs.get(y);
    const moved = x && order[i++] !== x;
    return {
      old: x,
      next: y,
      kind: !x
        ? "Added"
        : x.body_md !== y.body_md
          ? "Changed"
          : x.heading !== y.heading
            ? "Renamed"
            : x.headingSource !== y.headingSource ||
                x.heading_path !== y.heading_path
              ? "Changed"
              : moved
                ? "Moved"
                : "",
    };
  });
  for (const x of unused) rows.push({ old: x, kind: "Removed" });
  return rows;
}
export function blocks(md: string) {
  const slice = (node: Nodes) =>
    md.slice(node.position!.start.offset!, node.position!.end.offset!);
  return parser
    .parse(md)
    .children.flatMap((n) =>
      n.type === "list" && !n.ordered ? n.children.map(slice) : [slice(n)],
    );
}
export function blockPairs(a: string, b: string) {
  const left = blocks(a),
    right = blocks(b);
  const parts = diffArrays(left, right, { maxEditLength: 300 }) ?? [
    { removed: true, added: false, value: left },
    { added: true, removed: false, value: right },
  ];
  const out: { a?: string; b?: string }[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p.removed) {
      const add = parts[i + 1]?.added ? parts[++i]!.value : [];
      for (let j = 0; j < Math.max(add.length, p.value.length); j++)
        out.push({ a: p.value[j], b: add[j] });
    } else
      for (const v of p.value) out.push({ a: p.added ? undefined : v, b: v });
  }
  return out;
}
type Cell = { a?: string; b?: string };
// Cell-level comparison, or nothing when the whole tables must be shown instead.
export function tableRows(a: string, b: string): Cell[][] | undefined {
  const read = (md: string) => {
    const [table, ...rest] = parser.parse(md).children;
    if (rest.length || table?.type !== "table") return;
    const rows = table.children.map((row) =>
      row.children.map((cell) => {
        const first = cell.children[0],
          last = cell.children.at(-1);
        return first && last
          ? md.slice(first.position!.start.offset!, last.position!.end.offset!)
          : "";
      }),
    );
    const width = rows[0]!.length;
    // Text that would become a list or heading outside its table is unsafe.
    const safe = rows.every(
      (row) =>
        row.length === width &&
        row.every((cell) => {
          const nodes = parser.parse(cell).children;
          return (
            !cell ||
            (!cell.includes("\\|") &&
              nodes.length === 1 &&
              nodes[0]!.type === "paragraph")
          );
        }),
    );
    return safe
      ? { rows, shape: JSON.stringify([width, table.align]) }
      : undefined;
  };
  const left = read(a),
    right = read(b);
  if (!left || !right || left.shape !== right.shape) return;
  const [oldHead, ...oldRows] = left.rows,
    [newHead, ...newRows] = right.rows;
  const pair = (x: string[], y: string[]) =>
    x.map((cell, i) => ({ a: cell, b: y[i]! }));
  const out: Cell[][] = [pair(oldHead!, newHead!)];
  const parts = diffArrays(oldRows, newRows, {
    comparator: (x, y) => JSON.stringify(x) === JSON.stringify(y),
    maxEditLength: 300,
  });
  if (!parts) return;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (!p.removed && !p.added) {
      for (const row of p.value) out.push(pair(row, row));
      continue;
    }
    const removed = p.removed ? p.value : [],
      added = p.added ? p.value : parts[i + 1]?.added ? parts[++i]!.value : [];
    for (let j = 0; j < Math.max(removed.length, added.length); j++) {
      const x = removed[j],
        y = added[j];
      if (x && y && x.some((cell, k) => cell && cell === y[k]))
        out.push(pair(x, y));
      else {
        if (x) out.push(x.map((cell) => ({ a: cell })));
        if (y) out.push(y.map((cell) => ({ b: cell })));
      }
    }
  }
  // Differences that look the same on screen need the explained block view.
  const visible = out.flat().every(({ a: x, b: y }) => {
    if (x === undefined || y === undefined || x === y) return true;
    const p = inspect(x),
      q = inspect(y);
    return p.text !== q.text && !p.urls.length && !q.urls.length;
  });
  const changed = out.flat().some((cell) => cell.a !== cell.b);
  return visible && changed ? out : undefined;
}
export function inspect(md: string) {
  const urls: string[] = [];
  function walk(n: Nodes) {
    if ("url" in n) urls.push(n.url);
    if ("children" in n) n.children.forEach(walk);
  }
  const nodes = parser.parse(md).children;
  nodes.forEach(walk);
  const p = nodes[0];
  return {
    urls,
    text: toString(nodes as never).replace(/\s+/g, " "),
    simple:
      nodes.length === 1 &&
      p?.type === "paragraph" &&
      p.children.length === 1 &&
      p.children[0]?.type === "text" &&
      p.children[0].value === md,
  };
}
