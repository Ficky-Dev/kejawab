import {
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { open } from "../src/core/db.js";
import { embeddings } from "../src/core/embed.js";
import { core } from "../src/core/index.js";
import { localAdmin } from "../src/core/local.js";

const base =
  "https://huggingface.co/datasets/Wix/WixQA/resolve/d662dc42479c14e202eccd832f8c4b66a035c4cc/";
const dataDir = "eval/data/wixqa";
const questionFiles = {
  expert: "wixqa_expertwritten/test.jsonl",
  simulated: "wixqa_simulated/test.jsonl",
};
type Article = {
  id: string;
  title: string;
  contents: string;
  html_content: string;
};
type Question = { question: string; article_ids: string[] };

async function dataset<T>(file: string): Promise<T[]> {
  const path = join(dataDir, file);
  if (existsSync(path)) {
    console.log(`Using cached ${path}`);
  } else {
    console.log(`Downloading ${file}`);
    const response = await fetch(base + file);
    if (!response.ok || !response.body)
      throw Error(`Cannot download ${file}: HTTP ${response.status}`);
    const temp = mkdtempSync(join(dataDir, ".download-"));
    try {
      const partial = join(temp, basename(file));
      await pipeline(response.body, createWriteStream(partial));
      mkdirSync(dirname(path), { recursive: true });
      renameSync(partial, path);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  }
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line) as T);
}

const entities: Record<string, string> = {
  amp: "&",
  quot: '"',
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
};
function markdown(html: string) {
  return (
    html
      .replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[^]*?<\/\1\s*>/gi, "")
      .replace(
        /<h([1-6])\b[^>]*>([^]*?)<\/h\1\s*>/gi,
        (_, depth, heading) =>
          `\n\n${"#".repeat(Number(depth))} ${heading.replace(/\s+/g, " ").trim()}\n\n`,
      )
      .replace(/<li\b[^>]*>/gi, "\n- ")
      .replace(/<\/t[dh]\s*>\s*(?=<t[dh]\b)/gi, " | ")
      .replace(
        /<(?:br|hr)\b[^>]*>|<\/(?:div|p|li|ul|ol|tr|table|pre|figure|figcaption|blockquote|section|article)\s*>/gi,
        "\n",
      )
      .replace(/<\/?[a-z](?:[^'">]|"[^"]*"|'[^']*')*>/gi, "")
      // Decode in a single pass so escaped markup is not stripped or decoded twice.
      .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (original, entity: string) => {
        if (entity[0] !== "#")
          return Object.hasOwn(entities, entity) ? entities[entity] : original;
        const point = /^#x/i.test(entity)
          ? Number.parseInt(entity.slice(2), 16)
          : Number(entity.slice(1));
        return point > 0 &&
          point <= 0x10ffff &&
          !(point >= 0xd800 && point <= 0xdfff)
          ? String.fromCodePoint(point)
          : "\ufffd";
      })
      .replace(/[\t ]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

const args = process.argv.slice(2);
const selection = args.at(0);
if (
  args.length > 1 ||
  (selection !== undefined &&
    selection !== "expert" &&
    selection !== "simulated")
) {
  console.error("Usage: npm run eval:wixqa -- [expert|simulated]");
  process.exit(1);
}
const sets: (keyof typeof questionFiles)[] = selection
  ? [selection]
  : ["expert", "simulated"];
mkdirSync(dataDir, { recursive: true });
const corpus = await dataset<Article>("wix_kb_corpus/wix_kb_corpus.jsonl");
const ids = new Set(corpus.map((article) => article.id));
const questionSets = [];
for (const set of sets) {
  const questions = await dataset<Question>(questionFiles[set]);
  if (
    !questions.length ||
    questions.some(
      ({ article_ids }) =>
        !article_ids.length || article_ids.some((id) => !ids.has(id)),
    )
  )
    throw Error(
      `Invalid or missing gold article IDs in the ${set} question set`,
    );
  questionSets.push({ set, questions });
}

const dir = mkdtempSync(join(tmpdir(), "kb-wixqa-"));
const db = open(join(dir, "eval.db"));
try {
  const admin = localAdmin(db);
  const embed = embeddings(db);
  const c = core(db, embed);
  const started = performance.now();
  c.createProject(admin, "wix", "Wix", "public");
  db.transaction(() => {
    for (const { id, title, contents, html_content } of corpus) {
      const draft = c.draft(admin, {
        slug: id,
        project: "wix",
        title,
        body_md: markdown(html_content) || contents,
      });
      c.publish(admin, draft.id);
    }
  })();
  const importMs = performance.now() - started;
  const articles = db
    .prepare("SELECT count(*) FROM articles WHERE status='published'")
    .pluck()
    .get() as number;
  const sections = db
    .prepare("SELECT count(*) FROM sections")
    .pluck()
    .get() as number;
  if (articles !== corpus.length)
    throw Error(`Published ${articles} articles; expected ${corpus.length}`);
  console.log(
    `Imported ${articles} articles, ${sections} sections in ${importMs.toFixed(1)} ms`,
  );

  if (embed) {
    console.log("Filling embeddings for hybrid search");
    await embed.fill();
  }
  const runs = [];
  for (const { set, questions } of questionSets) {
    for (const mode of embed ? ["keyword", "hybrid"] : ["keyword"]) {
      const rows: {
        question: string;
        goldIds: string[];
        top10ArticleIds: string[];
        firstGoldRank: number | null;
        recallAt5: number;
        hitInTop5Sections: boolean;
        searchMs: number;
      }[] = [];
      for (const { question, article_ids: goldIds } of questions) {
        const start = performance.now();
        const hits =
          mode === "keyword"
            ? await c.search(admin, { query: question, limit: 50 }, true)
            : await c.search(admin, { query: question, limit: 50 });
        const searchMs = performance.now() - start;
        const sectionIds = hits.map(({ slug }) => slug as string);
        const articleIds = [...new Set(sectionIds)];
        const rank = articleIds.findIndex((id) => goldIds.includes(id)) + 1;
        const top10ArticleIds = articleIds.slice(0, 10);
        rows.push({
          question,
          goldIds,
          top10ArticleIds,
          firstGoldRank: rank || null,
          recallAt5:
            goldIds.filter((id) => top10ArticleIds.slice(0, 5).includes(id))
              .length / goldIds.length,
          hitInTop5Sections: sectionIds
            .slice(0, 5)
            .some((id) => goldIds.includes(id)),
          searchMs,
        });
      }
      const mean = (value: (row: (typeof rows)[number]) => number) =>
        rows.reduce((sum, row) => sum + value(row), 0) / rows.length;
      const hitAt = (k: number) =>
        mean(({ firstGoldRank: rank }) => Number(rank !== null && rank <= k));
      const latencies = rows
        .map(({ searchMs }) => searchMs)
        .sort((a, b) => a - b);
      const n = rows.length;
      runs.push({
        summary: {
          set,
          mode,
          questions: n,
          "hit@1": hitAt(1),
          "hit@3": hitAt(3),
          "hit@5": hitAt(5),
          "hit@10": hitAt(10),
          "recall@5": mean((row) => row.recallAt5),
          "MRR@10": mean(({ firstGoldRank: rank }) =>
            rank !== null && rank <= 10 ? 1 / rank : 0,
          ),
          "hit in top 5 sections": mean((row) => Number(row.hitInTop5Sections)),
          medianMs:
            (latencies[Math.floor((n - 1) / 2)] +
              latencies[Math.floor(n / 2)]) /
            2,
          p95Ms: latencies[Math.ceil(0.95 * n) - 1],
        },
        rows,
      });
    }
  }
  console.table(
    runs.map(({ summary }) =>
      Object.fromEntries(
        Object.entries(summary).map(([key, value]) => [
          key,
          typeof value !== "number" || key === "questions"
            ? value
            : key.endsWith("Ms")
              ? value.toFixed(1)
              : key === "MRR@10"
                ? value.toFixed(3)
                : `${(100 * value).toFixed(1)}%`,
        ]),
      ),
    ),
  );
  const timestamp = new Date().toISOString().replace(/:/g, "-");
  const path = `eval/results/wixqa-${timestamp}.json`;
  mkdirSync("eval/results", { recursive: true });
  writeFileSync(
    path,
    JSON.stringify({ importMs, articles, sections, runs }, null, 2) + "\n",
  );
  console.log(`Wrote ${path}`);
} finally {
  db.close();
  rmSync(dir, { recursive: true });
}
