import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { open } from "../src/core/db.js";
import { embeddings } from "../src/core/embed.js";
import { core } from "../src/core/index.js";
import { localAdmin, importFolder } from "../src/core/local.js";
const dir = mkdtempSync(tmpdir() + "/kb-"),
  db = open(dir + "/eval.db"),
  a = localAdmin(db),
  embed = embeddings(db),
  c = core(db, embed);
try {
  for (const p of ["people", "operations", "payroll"])
    c.createProject(a, p, p, p === "payroll" ? "restricted" : "public");
  importFolder(db, a, "samples");
  const scores = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  if (embed) {
    await embed.fill();
    scores.push([0, 0, 0]);
  }
  let n = 0;
  for (const item of JSON.parse(readFileSync("eval/golden.json", "utf8"))) {
    const results: string[][] = [];
    for (const query of [item.question, ...item.queries])
      results.push(
        (await c.search(a, { query, limit: 5 }, true)).map((h) =>
          h.url.slice(3),
        ),
      );
    const groups = [results.slice(0, 1), results.slice(1)];
    if (embed) {
      const hybrid = (
        await c.search(a, { query: item.question, limit: 5 })
      ).map((h) => h.url.slice(3));
      groups.push([hybrid]);
      results.push(hybrid);
    }
    if (!item.expected) {
      console.log(item.question, results.map((r) => r[0] ?? "-").join(", "));
      continue;
    }
    const [slug, anchor] = item.expected.split("#");
    if (
      !c
        .read(a, slug)
        .sections.some((r: { anchor: string }) => r.anchor === anchor)
    )
      throw Error(item.expected);
    n++;
    groups.forEach((group, i) =>
      [1, 3, 5].forEach((k, j) => {
        if (group.some((r) => r.slice(0, k).includes(item.expected)))
          scores[i][j]++;
      }),
    );
  }
  scores.forEach((row, i) =>
    console.log(
      [
        embed ? "keyword raw question" : "raw question",
        "any listed query",
        "hybrid raw question",
      ][i],
      row
        .map((x, j) => `hit@${[1, 3, 5][j]} ${x}/${n} (${(100 * x) / n}%)`)
        .join(", "),
    ),
  );
} finally {
  db.close();
  rmSync(dir, { recursive: true });
}
