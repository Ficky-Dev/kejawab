import type Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { load } from "sqlite-vec";
const hash = (...parts: string[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");
const format = (template: string, values: Record<string, string>) =>
  template.replace(/\{(query|title|text)\}/g, (_, name) => values[name] ?? "");
function* split(body: string, size: number) {
  let start = 0;
  do {
    let end = Math.min(start + size, body.length);
    while (Buffer.byteLength(body.slice(start, end)) > size)
      end = start + Math.floor((end - start) * 0.8);
    if (end < body.length) {
      const para = body.lastIndexOf("\n\n", end - 2);
      if (para > start) end = para + 2;
      if (/[\uD800-\uDBFF]/.test(body[end - 1])) end--;
    }
    yield body.slice(start, end);
    start = end;
  } while (start < body.length);
}
export function embeddings(db: Database.Database, env = process.env) {
  const {
    EMBED_BASE_URL: url,
    EMBED_MODEL: model = "embeddinggemma",
    EMBED_API_KEY: key,
    EMBED_QUERY_TEMPLATE: q = "task: search result | query: {query}",
    EMBED_DOC_TEMPLATE: d = "title: {title} | text: {text}",
  } = env;
  if (!url) return;
  load(db);
  const config = hash(model, q, d);
  async function request(input: string[], timeout: number) {
    const response = await fetch(url!.replace(/\/$/, "") + "/embeddings", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify({ model, input }),
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw Error(`Embedding HTTP ${response.status}`);
    const { data } = (await response.json()) as {
      data: { index: number; embedding: number[] }[];
    };
    if (!Array.isArray(data) || data.length !== input.length)
      throw Error("Invalid embedding count");
    return data
      .sort((a, b) => a.index - b.index)
      .map(({ index, embedding: v }, i) => {
        if (
          index !== i ||
          !Array.isArray(v) ||
          !v.length ||
          v.length !== data[0].embedding.length ||
          !v.every(Number.isFinite)
        )
          throw Error("Invalid embedding");
        const norm = Math.hypot(...v);
        if (!norm || !Number.isFinite(norm)) throw Error("Invalid norm");
        return Buffer.from(Float32Array.from(v, (x) => x / norm).buffer);
      });
  }
  const dimension = () =>
    (
      db
        .prepare(
          "SELECT length(embedding) n FROM chunks JOIN vectors USING(key) WHERE config=? LIMIT 1",
        )
        .get(config) as { n: number } | undefined
    )?.n;
  function validate(vector: Buffer) {
    if ((dimension() ?? vector.length) !== vector.length)
      throw Error("Embedding dimension changed");
  }
  const prepare = db.transaction(() => {
    db.prepare("DELETE FROM chunks WHERE config<>?").run(config);
    const insert = db.prepare("INSERT OR IGNORE INTO chunks VALUES(?,?,?,?)");
    const rows = db
      .prepare(
        `SELECT s.id,a.title,s.heading_path,s.body_md FROM sections s JOIN articles a ON a.id=s.article_id WHERE a.status='published' AND NOT EXISTS(SELECT 1 FROM chunks WHERE section_id=s.id)`,
      )
      .all() as {
      id: number;
      title: string;
      heading_path: string;
      body_md: string;
    }[];
    for (const r of rows) {
      const title = [r.title, r.heading_path]
        .filter(Boolean)
        .join(" > ")
        .slice(0, 300);
      const size = Math.floor(
        (1800 - Buffer.byteLength(format(d, { title }))) /
          Math.max(1, d.split("{text}").length - 1),
      );
      if (size < 8) throw Error("Document template too long");
      for (const text of split(r.body_md, size)) {
        const input = format(d, { title, text });
        insert.run(r.id, config, hash(config, input), input);
      }
    }
    return db
      .prepare(
        "DELETE FROM vectors WHERE NOT EXISTS(SELECT 1 FROM chunks WHERE chunks.key=vectors.key)",
      )
      .run().changes;
  });
  async function fill() {
    let added = 0,
      removed = 0;
    while (db.open) {
      removed += prepare.immediate();
      const batch = db
        .prepare(
          `SELECT DISTINCT key,input FROM chunks LEFT JOIN vectors USING(key) WHERE config=? AND embedding IS NULL LIMIT 8`,
        )
        .all(config) as { key: string; input: string }[];
      if (!batch.length) break;
      const vectors = await request(
        batch.map((x) => x.input),
        60000,
      );
      if (!db.open) break;
      db.transaction(() => {
        validate(vectors[0]);
        // A republish cascades away old references even when SQLite recycles IDs.
        const put = db.prepare(
          "INSERT OR IGNORE INTO vectors SELECT ?,? WHERE EXISTS(SELECT 1 FROM chunks WHERE key=?)",
        );
        batch.forEach(
          ({ key }, i) => (added += put.run(key, vectors[i], key).changes),
        );
      }).immediate();
    }
    return { added, removed };
  }
  function start() {
    let delay = 2000;
    async function tick() {
      if (!db.open) return;
      try {
        await fill();
        delay = 2000;
      } catch (e) {
        console.warn("Embedding retry", e);
        delay = Math.min(delay * 2, 60000);
      }
      setTimeout(tick, delay).unref();
    }
    void tick();
  }
  return {
    config,
    fill,
    start,
    async query(query: string) {
      const [v] = await request([format(q, { query })], 1500);
      validate(v);
      return v;
    },
  };
}
