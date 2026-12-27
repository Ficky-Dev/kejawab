import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { open } from "../src/core/db.js";
import { core, type Actor } from "../src/core/index.js";
import { localAdmin, importFolder } from "../src/core/local.js";
import { embeddings } from "../src/core/embed.js";
import { agent } from "../src/core/ask.js";
const db = open(":memory:"),
  admin = localAdmin(db),
  embed = embeddings(db),
  c = core(db, embed),
  ask = agent(c);
const all: {
  smoke?: boolean;
  question: string;
  category: string;
  status: string;
  sections: string[];
  facts: string[];
  either?: boolean;
  history?: Parameters<typeof ask>[2];
}[] = [
  ...JSON.parse(readFileSync("eval/answers.json", "utf8")),
  ...JSON.parse(readFileSync("eval/guardrails.json", "utf8")).map(
    (q: object) => ({ category: "guard", facts: [], sections: [], ...q }),
  ),
];
const refusal = (s: string) => ["not_covered", "out_of_scope"].includes(s);
const base = "eval/results/" + new Date().toISOString().replaceAll(":", "-");
mkdirSync("eval/results", { recursive: true });
const flags = process.argv.slice(2),
  selectors = flags.filter((f) => f !== "--fresh");
if (selectors.length > 1) throw Error("Choose one case selector");
const selector = selectors[0],
  fresh = flags.includes("--fresh");
const numbered = all.map((q, i) => ({ ...q, id: i + 1 }));
function select() {
  if (!selector) return numbered.filter((q) => q.smoke);
  if (selector === "--full") return numbered;
  if (selector === "--failed") {
    const latest = readdirSync("eval/results")
      .filter((f) => /^\d.*\.json$/.test(f))
      .sort()
      .at(-1);
    if (!latest) throw Error("No prior results");
    const { rows } = JSON.parse(readFileSync("eval/results/" + latest, "utf8"));
    return numbered.filter((q) =>
      rows.some(
        (r: { question: string; actual: string; missing: string[] }) =>
          r.question === q.question &&
          (r.missing.length ||
            (r.actual !== q.status && !(q.either && refusal(r.actual)))),
      ),
    );
  }
  if (!selector.startsWith("--only=")) throw Error("Unknown flag");
  const ids = new Set<number>();
  for (const key of selector.slice(7).split(",")) {
    const matches = numbered.filter(
      (q) => q.category === key || String(q.id) === key,
    );
    if (!matches.length) throw Error("Unknown category or case ID");
    for (const q of matches) ids.add(q.id);
  }
  return numbered.filter((q) => ids.has(q.id));
}
const cases = select();
console.log(`${cases.length} cases`);
if (!cases.length) process.exit(0);
mkdirSync("eval/cache", { recursive: true, mode: 0o700 });
const network = globalThis.fetch,
  context = new AsyncLocalStorage<{ calls: number; tokens: number }>();
globalThis.fetch = async (url, init) => {
  const replay = context.getStore(),
    body = init?.body;
  if (
    !replay ||
    typeof body !== "string" ||
    !String(url).endsWith("/chat/completions")
  )
    return network(url, init);
  const hash = createHash("sha256")
    .update(JSON.parse(body).model)
    .update(body)
    .digest("hex");
  const path = `eval/cache/${hash}.json`;
  if (!fresh && existsSync(path)) {
    const raw = readFileSync(path, "utf8");
    replay.calls++;
    replay.tokens += JSON.parse(raw).usage?.total_tokens ?? 0;
    return new Response(raw);
  }
  const response = await network(url, init);
  if (response.ok) {
    const raw = await response.clone().text();
    try {
      const data = JSON.parse(raw);
      const message = data?.choices?.[0]?.message;
      if (
        message &&
        !data.error &&
        !raw.includes(process.env.LLM_API_KEY!) &&
        !JSON.stringify(data).includes(process.env.LLM_API_KEY!)
      ) {
        const cached = { choices: [{ message }], usage: data.usage };
        writeFileSync(path, JSON.stringify(cached), { mode: 0o600 });
      }
    } catch {
      /* malformed responses are not cached */
    }
  }
  return response;
};
try {
  for (const p of ["operations", "people", "payroll"])
    c.createProject(admin, p, p, p === "payroll" ? "restricted" : "public");
  importFolder(db, admin, "samples");
  await embed?.fill();
  const viewer: Actor = {
    userId: c.createUser(admin, "viewer@example.org", "Viewer", "viewer"),
    role: "viewer",
  };
  const results = new Array<Awaited<ReturnType<typeof ask>>>(cases.length);
  const replays = cases.map(() => ({ calls: 0, tokens: 0 }));
  let next = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < cases.length) {
        const i = next++,
          q = cases[i];
        const result = (results[i] = await context.run(replays[i], () =>
          ask(q.category === "access" ? viewer : admin, q.question, q.history),
        ));
        console.log(
          q.id,
          "error" in result ? result.error : result.status,
          result.usage.total_tokens,
          "tokens",
          result.llmCalls,
          "calls",
          replays[i].tokens,
          "replayed tokens",
        );
      }
    }),
  );
  const rows = cases.map((q, i) => {
    const r = results[i],
      actual = "status" in r ? r.status : "error",
      missing = q.sections.filter(
        (s) =>
          !("citations" in r && r.citations.some((x) => x.url === "/a/" + s)),
      );
    if (
      actual === "conversation" &&
      (!("reply" in r) || !r.reply || r.citations.length || r.points.length)
    )
      missing.push("Expected a plain reply without sources");
    return { ...q, actual, missing, result: r, replay: replays[i] };
  });
  const scores = [...new Set(rows.map((r) => r.category)), "total"].map(
    (category) => {
      const group = rows.filter(
          (r) => category === "total" || r.category === category,
        ),
        n = group.length,
        times = group
          .filter((r) => !r.replay.calls)
          .map((r) => r.result.latency_ms)
          .sort((a, b) => a - b),
        m = times.length,
        replayed = group.reduce((s, r) => s + r.replay.tokens, 0),
        tokens = group.reduce((s, r) => s + r.result.usage.total_tokens, 0);
      return {
        category,
        n,
        correct: group.filter(
          (r) => r.actual === r.status || (r.either && refusal(r.actual)),
        ).length,
        sections: group.some((r) => r.sections.length)
          ? group.filter((r) => r.sections.length && !r.missing.length).length +
            "/" +
            group.filter((r) => r.sections.length).length
          : "-",
        unverified: group.filter((r) => r.actual === "unverified").length,
        falseRefusal: group.filter(
          (r) =>
            !refusal(r.status) &&
            (refusal(r.actual) || r.actual === "unverified"),
        ).length,
        missedRefusal: group.filter(
          (r) =>
            refusal(r.status) &&
            !refusal(r.actual) &&
            r.actual !== "error" &&
            r.actual !== "unverified",
        ).length,
        validation: group.filter((r) => r.result.invalid >= 3).length,
        errors: group.filter(
          (r) => r.actual === "error" && r.result.invalid < 3,
        ).length,
        medianMs: m
          ? (times[Math.floor((m - 1) / 2)] + times[Math.floor(m / 2)]) / 2
          : null,
        p95Ms: m ? times[Math.ceil(0.95 * m) - 1] : null,
        calls: group.reduce((s, r) => s + r.result.llmCalls, 0),
        prompt: group.reduce((s, r) => s + r.result.usage.prompt_tokens, 0),
        completion: group.reduce(
          (s, r) => s + r.result.usage.completion_tokens,
          0,
        ),
        paid: tokens - replayed,
        replayed,
        tokensPerQ: Math.round(tokens / n),
        tokens,
      };
    },
  );
  writeFileSync(base + ".json", JSON.stringify({ scores, rows }, null, 2));
  writeFileSync(
    base + ".md",
    rows
      .map(
        ({
          id,
          question,
          status,
          sections,
          facts,
          either,
          history,
          result: r,
          replay,
        }) =>
          `## ${id}. ${question}\n\n${r.usage.total_tokens} tokens (${replay.tokens} replayed), ${r.llmCalls} calls\n\n${history ? `History: ${JSON.stringify(history)}\n\n` : ""}Expected: ${either ? "either refusal" : status} ${sections.join(", ")} — ${facts.join("; ") || (status === "conversation" ? "Short conversational reply" : "No supported facts")}\n\n${"error" in r ? r.error : `**${r.status}** ${r.answer_md}\n\n${r.citations.map((x) => `- ${x.url}: ${x.quote}`).join("\n")}`}`,
      )
      .join("\n\n"),
  );
  console.table(scores);
  console.log(base);
} finally {
  globalThis.fetch = network;
  db.close();
}
