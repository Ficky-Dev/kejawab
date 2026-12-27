import type Database from "better-sqlite3";
import { z } from "zod";

const integer = z.union([
  z.number().int(),
  z
    .string()
    .regex(/^-?\d+$/)
    .transform(Number),
]);
export const source = z
  .union([
    z.literal("all"),
    z.literal("staff"),
    z.coerce.number().int().positive(),
  ])
  .default("all");
export function sourceFilter(value: z.output<typeof source>) {
  return value === "all"
    ? "1"
    : `user_id IN (SELECT id FROM users WHERE widget_id ${value === "staff" ? "IS NULL" : `=${Number(value)}`})`;
}
const period = z.object({
  source,
  days: integer.refine((n) => [7, 30, 90].includes(n)).default(30),
  offset: integer.refine((n) => Math.abs(n) <= 840).default(0),
});
function citations(result: string) {
  const slugs = new Set<string>();
  try {
    const points = JSON.parse(result)?.points;
    if (Array.isArray(points))
      for (const p of points)
        if (Array.isArray(p?.citations))
          for (const c of p.citations)
            if (typeof c?.slug === "string") slugs.add(c.slug);
  } catch {
    /* A damaged result still counts as a question. */
  }
  return slugs;
}
function median(times: number[]) {
  times.sort((a, b) => a - b);
  const mid = Math.floor(times.length / 2);
  return times.length
    ? (times[mid]! + times[Math.floor((times.length - 1) / 2)]!) / 2
    : null;
}
function questions() {
  return {
    questions: 0,
    relevant: 0,
    answered: 0,
    up: 0,
    down: 0,
    times: [] as number[],
  };
}
function count(group: ReturnType<typeof questions>, row: Record<string, any>) {
  group.questions++;
  if (!["out_of_scope", "conversation"].includes(row.status)) group.relevant++;
  if (row.status === "answered") group.answered++;
  if (row.feedback === "up") group.up++;
  if (row.feedback === "down") group.down++;
  if (row.status !== "error" && row.latency_ms != null)
    group.times.push(row.latency_ms);
}
function breakdown() {
  return { input: 0, output: 0, input_count: 0, output_count: 0 };
}
function add(group: ReturnType<typeof breakdown>, row: Record<string, any>) {
  if (row.input_tokens != null) {
    group.input += row.input_tokens;
    group.input_count++;
  }
  if (row.output_tokens != null) {
    group.output += row.output_tokens;
    group.output_count++;
  }
}
export function statistics(db: Database.Database, input: unknown) {
  const { days, offset, source } = period.parse(input),
    shift = offset * 60000,
    day = 86400000;
  const end = (Math.floor((Date.now() + shift) / day) + 1) * day,
    start = end - days * day;
  const utc = (time: number) =>
    new Date(time - shift).toISOString().slice(0, 19).replace("T", " ");
  const daily = Array.from({ length: days }, (_, i) => ({
    day: new Date(start + i * day).toISOString().slice(0, 10),
    answered: 0,
    other: 0,
    chat: 0,
    saved: 0,
    imports: 0,
  }));
  const people = new Set<number>(),
    overall = questions(),
    counts = new Map<string, number>(),
    missing = new Map<
      string,
      { question: string; count: number; latest: string }
    >();
  const bucket = (date: string) =>
    daily[
      Math.floor(
        (Date.parse(date.replace(" ", "T") + "Z") + shift - start) / day,
      )
    ]!;
  const models = new Map<
    string,
    ReturnType<typeof questions> & ReturnType<typeof breakdown>
  >();
  const imports = new Map<
    string,
    { imports: number } & ReturnType<typeof breakdown>
  >();
  let unknown_model = 0;
  const tokens = {
    chat: 0,
    chat_counted: 0,
    reused: 0,
    saved: 0,
    imports: 0,
    import_count: 0,
  };
  const pdf = db.prepare(
    `SELECT created_at,tokens,model,input_tokens,output_tokens FROM import_logs WHERE ${typeof source === "number" ? 0 : 1} AND created_at>=? AND created_at<?`,
  );
  for (const row of pdf.iterate(utc(start), utc(end)) as Iterable<
    Record<string, any>
  >) {
    tokens.import_count++;
    tokens.imports += row.tokens;
    bucket(row.created_at).imports += row.tokens;
    if (!row.model) continue;
    const group = imports.get(row.model) ?? { imports: 0, ...breakdown() };
    group.imports++;
    add(group, row);
    imports.set(row.model, group);
  }
  const compactions = new Map<string, ReturnType<typeof breakdown>>();
  let compacted = 0;
  const summaries = db.prepare(
    `SELECT created_at,tokens,model,input_tokens,output_tokens FROM chat_summaries WHERE ${sourceFilter(source)} AND created_at>=? AND created_at<?`,
  );
  for (const row of summaries.iterate(utc(start), utc(end)) as Iterable<
    Record<string, any>
  >) {
    compacted += row.tokens;
    tokens.chat += row.tokens;
    bucket(row.created_at).chat += row.tokens;
    if (!row.model) continue;
    if (!models.has(row.model))
      models.set(row.model, { ...questions(), ...breakdown() });
    const group = compactions.get(row.model) ?? breakdown();
    add(group, row);
    compactions.set(row.model, group);
  }
  let conversation = 0;
  const logs = db.prepare(
    `SELECT user_id,question,status,feedback,latency_ms,tokens,saved,result,created_at,model,input_tokens,output_tokens FROM chat_logs WHERE ${sourceFilter(source)} AND created_at>=? AND created_at<?`,
  );
  for (const row of logs.iterate(utc(start), utc(end)) as Iterable<
    Record<string, any>
  >) {
    count(overall, row);
    if (row.status === "conversation") conversation++;
    const entry = bucket(row.created_at);
    entry.chat += row.tokens ?? 0;
    if (row.saved != null) {
      tokens.reused++;
      tokens.saved += row.saved;
      entry.saved += row.saved;
    } else if (row.model) {
      const group = models.get(row.model) ?? { ...questions(), ...breakdown() };
      count(group, row);
      add(group, row);
      models.set(row.model, group);
    } else unknown_model++;
    if (row.tokens != null) {
      tokens.chat += row.tokens;
      tokens.chat_counted++;
    }
    people.add(row.user_id);
    if (row.status === "answered") entry.answered++;
    else if (!["out_of_scope", "conversation"].includes(row.status))
      entry.other++;
    if (
      ["not_covered", "partial", "unverified", "error"].includes(row.status)
    ) {
      const question = row.question.trim(),
        key = question.toLowerCase(),
        prev = missing.get(key);
      if (prev && prev.latest > row.created_at) prev.count++;
      else
        missing.set(key, {
          question,
          count: (prev?.count ?? 0) + 1,
          latest: row.created_at,
        });
    }
    for (const slug of citations(row.result))
      counts.set(slug, (counts.get(slug) ?? 0) + 1);
  }
  const { times, ...summary } = overall;
  const articles = db
    .prepare("SELECT slug,title FROM articles WHERE status='published'")
    .all() as { slug: string; title: string }[];
  const cited = articles
    .filter((a) => counts.has(a.slug))
    .map((a) => ({ ...a, count: counts.get(a.slug)! }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);
  const unanswered = [...missing.values()]
    .sort((a, b) => b.count - a.count || b.latest.localeCompare(a.latest))
    .slice(0, 5)
    .map(({ question, count }) => ({ question, count }));
  return {
    ...summary,
    tokens: { ...tokens, ...(compacted ? { compacted } : {}) },
    people: people.size,
    conversation,
    out_of_scope: summary.questions - summary.relevant - conversation,
    median: median(times),
    unknown_model,
    models: [...models]
      .map(([model, { times, input, output, ...group }]) => ({
        model,
        ...group,
        ...(compactions.has(model)
          ? { compaction: compactions.get(model) }
          : {}),
        median: median(times),
        input: group.input_count ? input / group.input_count : null,
        output: group.output_count ? output / group.output_count : null,
      }))
      .sort((a, b) => b.questions - a.questions),
    import_models: [...imports].map(([model, group]) => ({
      model,
      imports: group.imports,
      input: group.input_count ? group.input : null,
      output: group.output_count ? group.output : null,
    })),
    daily,
    cited,
    unanswered,
  };
}
