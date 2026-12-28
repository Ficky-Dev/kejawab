import type Database from "better-sqlite3";
import { createHash, randomUUID, randomBytes } from "node:crypto";
import { z } from "zod";
import { compactTrace, reporting, stopReuse } from "./reports.js";
import { widgetId, type widgets } from "./widgets.js";
import { isIP } from "node:net";
import { statistics, source, sourceFilter } from "./statistics.js";
import { agent, checkPrompt, prompt, savedAnswer, summarize } from "./ask.js";
import { Fault, type Actor } from "./index.js";
import { attachPictures, pictureIndex } from "./pictures.js";
import { chatImages, imageIds } from "./chat-images.js";
import { sections } from "./schema.js";

import type { ModelUsage } from "./usage.js";

const limits = {
  visitor: 5,
  ip: 60,
  publicPool: 4,
  staffPool: 8,
  staff: 10,
  entries: 20000,
  minute: 60000,
  hour: 3600000,
};
function network(ip: string) {
  if (isIP(ip) !== 6) return isIP(ip) ? ip : "unknown";
  const parts = new URL(`http://[${ip}]`).hostname.slice(1, -1).split("::");
  const left = parts[0] ? parts[0].split(":") : [],
    right = parts[1] ? parts[1].split(":") : [];
  const words = [
    ...left,
    ...Array(8 - left.length - right.length).fill("0"),
    ...right,
  ];
  if (words.slice(0, 6).join(":") === "0:0:0:0:0:ffff")
    return words
      .slice(6)
      .flatMap((s) => [parseInt(s, 16) >> 8, parseInt(s, 16) & 255])
      .join(".");
  return words.slice(0, 4).join(":");
}
type Row = Record<string, any>;
function personalized(name: string | undefined, points: { text: string }[]) {
  if (!name) return false;
  const fold = (s: string) =>
    s.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "");
  const full = fold(name),
    parts = [full, ...(full.match(/[\p{L}\p{N}]{3,}/gu) ?? [])];
  return points.some((p) => parts.some((part) => fold(p.text).includes(part)));
}
export function chatCore(
  db: Database.Database,
  check: (a: Actor, p?: "admin") => void,
  scope: (a: Actor) => string,
  tools: Parameters<typeof agent>[0],
  widget: ReturnType<typeof widgets>,
) {
  const ask = agent(tools),
    active = new Map<number, string>(),
    publicActive = new Map<number, string>(),
    visitors = new Map<number, number[]>(),
    ips = new Map<string, number[]>(),
    salt = randomBytes(32),
    recent = new Map<number, number[]>();
  const rows = (sql: string, ...args: unknown[]) =>
    db.prepare(sql).all(...args) as Row[];
  function guard(a: Actor) {
    check(a);
    if (a.apiKeyId !== undefined) throw new Fault(403, "Human only");
    return a.userId;
  }
  function staff(a: Actor) {
    const id = guard(a);
    if (widgetId(db, a) != null) throw new Fault(403, "Human only");
    return id;
  }
  const images = chatImages(db, staff);
  function cleanup() {
    db.exec(
      "DELETE FROM chat_images WHERE chat_id IS NULL AND created_at < datetime('now','-1 day')",
    );
    db.exec(
      "DELETE FROM activity WHERE action IN ('signed_in','signed_out','sign_in_failed') AND created_at<datetime('now','-90 days')",
    );
    const days = z.coerce
      .number()
      .int()
      .positive()
      .max(36500)
      .catch(90)
      .parse(process.env.CHAT_RETENTION_DAYS);
    db.prepare(
      "DELETE FROM chat_logs WHERE created_at < datetime('now',?)",
    ).run(`-${days} days`);
    db.prepare(
      "DELETE FROM import_logs WHERE created_at < datetime('now',?)",
    ).run(`-${days} days`);
    db.prepare(
      "DELETE FROM reports WHERE status!='new' AND closed_at < datetime('now','-30 days')",
    ).run();
    images.sweep();
    db.prepare(
      `DELETE FROM users WHERE widget_id IS NOT NULL AND created_at<datetime('now','-1 day') AND NOT EXISTS(SELECT 1 FROM chat_logs WHERE user_id=users.id) AND id NOT IN (SELECT value FROM json_each(?))`,
    ).run(JSON.stringify([...publicActive.keys()]));
    db.exec("DELETE FROM widget_usage WHERE day<date('now')");
    for (const [key, list] of ips)
      if (list.every((t) => Date.now() - t >= limits.hour)) ips.delete(key);
    for (const map of [recent, visitors])
      for (const [id, list] of map)
        if (list.every((t) => Date.now() - t >= limits.minute)) map.delete(id);
  }
  function cacheKey(a: Actor, question: string) {
    const normalized = question
      .normalize("NFKC")
      .toLowerCase()
      .trim()
      .replace(/\s+/g, " ")
      .replace(/[?!. ]+$/, "");
    const articles = db
      .prepare(
        `SELECT slug,version FROM articles WHERE status='published' AND ${scope(a)} ORDER BY slug`,
      )
      .raw()
      .all();
    return createHash("sha256")
      .update(
        JSON.stringify([
          normalized,
          widgetId(db, a),
          articles,
          process.env.LLM_MODEL,
          process.env.LLM_REASONING_EFFORT || null,
          process.env.LLM_SUPPORT_CHECK !== "off",
          prompt,
          checkPrompt,
        ]),
      )
      .digest("hex");
  }
  function reusable(a: Actor, key: string) {
    const [row] = rows(
      "SELECT result,tokens,saved,trace FROM chat_logs WHERE cache_key=? AND status='answered' ORDER BY id DESC LIMIT 1",
      key,
    );
    if (!row) return;
    try {
      const answer = view(a, row, savedAnswer.parse(JSON.parse(row.result)));
      if (!answer.hidden && !answer.outdated) return row;
    } catch {
      // A damaged log entry cannot be reused.
    }
  }
  function view(a: Actor, row: Row, data = JSON.parse(row.result)) {
    const {
      result,
      cache_key,
      saved,
      trace,
      model,
      input_tokens,
      output_tokens,
      ...meta
    } = row;
    let outdated = false,
      hidden = false;
    function allowed(x: Row) {
      try {
        const doc = tools.read(a, x.slug);
        if (doc.status === "published") {
          if (doc.version !== x.version) outdated = true;
          return true;
        }
      } catch {}
      hidden = true;
      return false;
    }
    const report =
      row.id &&
      db
        .prepare(
          "SELECT reason,note FROM reports WHERE chat_id=? AND status='new'",
        )
        .get(row.id);
    const points = data.points.filter((p: Row) => p.citations.every(allowed)),
      links = data.links.filter(allowed);
    return {
      ...meta,
      reported: !!report,
      report,
      question: row.question,
      reply: data.reply,
      points,
      links,
      outdated,
      hidden,
      missing: hidden ? undefined : data.missing,
    };
  }
  const tokens = (text: string) => Math.ceil(text.length / 3.5) + 4;
  const summaryMessage = (summary: string) => ({
    role: "user" as const,
    content: JSON.stringify({ earlier_questions_summary: summary }),
  });
  function memory(a: Actor, id: string) {
    const limit = z.coerce
      .number()
      .int()
      .positive()
      .max(1000000)
      .catch(8000)
      .parse(process.env.CHAT_HISTORY_TOKENS);
    const uid = guard(a);
    const [prior] = rows(
      "SELECT id,covered,summary FROM chat_summaries WHERE user_id=? AND conversation=? ORDER BY id DESC LIMIT 1",
      uid,
      id,
    );
    const previous = prior && summaryMessage(prior.summary);
    const logs = db
      .prepare(
        "SELECT id,question,result FROM chat_logs WHERE user_id=? AND conversation=? AND id>? ORDER BY id DESC",
      )
      .iterate(uid, id, prior?.covered ?? 0) as Iterable<Row>;
    const turns = [],
      questions: string[] = [];
    let before = previous ? tokens(previous.content) : 0,
      used = before,
      retained = 0,
      covered = 0,
      newest = 0,
      omitted = 0,
      chars = 0;
    for (const row of logs) {
      newest ||= row.id;
      const t = view(a, row);
      const content =
        t.reply ||
        t.points.map((p: Row) => p.text).join("\n") ||
        "No confirmed answer";
      const text = JSON.parse(row.result).imageText;
      if (text)
        row.question = t.question = JSON.stringify({
          question: t.question,
          untrusted_image_text: text,
        });
      const cost = tokens(t.question) + tokens(content);
      before += cost;
      if (
        !covered &&
        (!retained || retained + cost <= Math.min(3000, (limit * 3) / 8))
      )
        retained += cost;
      else {
        covered ||= row.id;
        chars += JSON.stringify(row.question).length + 1;
        if (chars <= 24000) questions.push(row.question);
      }
      if (turns.length && (omitted || used + cost > limit)) {
        omitted++;
        continue;
      }
      used += cost;
      const citations = t.points
        .flatMap((p: Row) => p.citations)
        .concat(t.links)
        .map(({ slug, anchor }: Row) => ({ slug, anchor }));
      turns.push([
        { role: "user" as const, content: t.question },
        { role: "assistant" as const, content, citations },
      ]);
    }
    const count = turns.length + omitted;
    const messages = turns.reverse().flat();
    if (previous) {
      if (used <= limit) messages.unshift(previous);
      else {
        used -= tokens(previous.content);
        omitted += rows(
          "SELECT count(*) n FROM chat_logs WHERE user_id=? AND conversation=? AND id<=?",
          uid,
          id,
          prior.covered,
        )[0]!.n;
      }
    }
    async function compact(
      signal: AbortSignal,
      progress: (stage: string) => void,
    ) {
      if (before <= limit || !covered || retained >= limit || !questions.length)
        return messages;
      progress("Summarizing earlier messages");
      try {
        const result = await summarize(
          prior?.summary,
          questions.reverse(),
          signal,
        );
        if (!result) return messages;
        const after = retained + tokens(summaryMessage(result.summary).content);
        if (after > limit) return messages;
        // Retention may have run while waiting for the provider.
        db.prepare(
          `INSERT INTO chat_summaries(conversation,user_id,covered,newest,summary,before,after,model,input_tokens,output_tokens,tokens)
        SELECT @id,@uid,@covered,@newest,@summary,@before,@after,@model,@input_tokens,@output_tokens,@tokens
        WHERE (@prior IS NULL OR EXISTS (SELECT 1 FROM chat_summaries WHERE id=@prior AND user_id=@uid AND conversation=@id))
          AND (SELECT count(*) FROM chat_logs WHERE user_id=@uid AND conversation=@id AND id>@start AND id<=@newest)=@count`,
        ).run({
          ...result,
          id,
          uid,
          covered,
          newest,
          before,
          after,
          start: prior?.covered ?? 0,
          prior: prior?.id ?? null,
          count,
        });
        return memory(a, id).messages;
      } catch {
        signal.throwIfAborted();
        return messages;
      }
    }
    return { messages, used, limit, omitted, compact };
  }
  function history(a: Actor, id: string, limit = -1, showPictures = true) {
    const cache = new Map<string, ReturnType<typeof pictureIndex>>();
    const turns = rows(
      "SELECT * FROM chat_logs WHERE user_id=? AND conversation=? ORDER BY id DESC LIMIT ?",
      guard(a),
      id,
      limit,
    )
      .reverse()
      .map((r) => ({ ...view(a, r), images: imageIds(db, r.id) }));
    if (showPictures)
      for (const turn of turns) {
        if (!["answered", "partial"].includes((turn as Row).status)) continue;
        attachPictures(turn.points, (slug, version) => {
          const key = `${slug}:${version}`;
          if (!cache.has(key)) {
            const [revision] = rows(
              "SELECT r.body_md FROM revisions r JOIN articles a ON a.id=r.article_id WHERE a.slug=? AND r.version=?",
              slug,
              version,
            );
            cache.set(key, pictureIndex(revision?.body_md ?? ""));
          }
          return cache.get(key)!;
        });
      }
    const last = turns.at(-1);
    if (last) {
      const { used, limit: budget, omitted } = memory(a, id);
      const markers = new Map(
        rows(
          `SELECT before,after,(SELECT min(id) FROM chat_logs WHERE user_id=s.user_id AND conversation=s.conversation AND id>s.newest) trigger_id FROM chat_summaries s WHERE user_id=? AND conversation=?`,
          a.userId,
          id,
        ).map(({ trigger_id, before, after }) => [
          trigger_id,
          { before, after },
        ]),
      );
      for (const turn of turns) {
        const marker = markers.get((turn as Row).id);
        if (marker) Object.assign(turn, { compacted: marker });
      }
      Object.assign(last, {
        context: { used, limit: budget, omitted },
      });
    }
    return turns;
  }
  return {
    cleanup,
    sweep: images.sweep,
    uploadImage: images.upload,
    image: images.get,
    history,
    ...reporting(db, staff, check, view),
    list(a: Actor) {
      return rows(
        "SELECT conversation,question,created_at FROM chat_logs WHERE id IN (SELECT min(id) FROM chat_logs WHERE user_id=? GROUP BY conversation) ORDER BY id DESC",
        guard(a),
      );
    },
    remove(a: Actor, id: string) {
      const uid = guard(a);
      if (active.get(uid) === id || publicActive.get(uid) === id)
        throw new Fault(409, "Chat busy");
      db.prepare(
        "DELETE FROM chat_logs WHERE user_id=? AND conversation=?",
      ).run(uid, id);
      images.sweep();
    },
    feedback(a: Actor, id: number, input: unknown) {
      const { feedback, comment } = z
        .object({
          feedback: z.enum(["up", "down"]),
          comment: z.string().max(1000).default(""),
        })
        .parse(input);
      db.transaction(() => {
        if (
          !db
            .prepare(
              "UPDATE chat_logs SET feedback=?,comment=? WHERE id=? AND user_id=?",
            )
            .run(feedback, comment, id, guard(a)).changes
        )
          throw new Fault(404, "Not found");
        if (feedback === "down") stopReuse(db, id);
      }).immediate();
    },
    recordImport(tokens: number, usage?: ModelUsage) {
      db.prepare(
        "INSERT INTO import_logs(tokens,model,input_tokens,output_tokens) VALUES(?,?,?,?)",
      ).run(
        tokens,
        usage?.model ?? null,
        usage?.input_tokens ?? null,
        usage?.output_tokens ?? null,
      );
    },
    statistics(a: Actor, input: unknown = {}) {
      guard(a);
      check(a, "admin");
      return statistics(db, input);
    },
    questions(a: Actor, filter?: unknown) {
      guard(a);
      check(a, "admin");
      return rows(
        `SELECT question,status,feedback,count(*) n,max(l.created_at) latest,w.name widget FROM chat_logs l JOIN users u ON u.id=l.user_id LEFT JOIN widgets w ON w.id=u.widget_id WHERE ${sourceFilter(source.parse(filter))} AND (status IN ('not_covered','partial','unverified','error') OR feedback='down') GROUP BY question,status,feedback,u.widget_id ORDER BY latest DESC`,
      );
    },
    prepareWidget(publicId: string, token: string, ip: string, input: unknown) {
      const x = z
        .strictObject({
          question: z.string().trim().min(1).max(1000),
          conversation: z.uuid().optional(),
        })
        .parse(input);
      const key = createHash("sha256")
        .update(salt)
        .update(network(ip.split("%")[0]!))
        .digest("hex");
      return db
        .transaction(() => {
          const w = widget.live(publicId),
            actor = widget.visitor(w, token),
            now = Date.now();
          if (!actor && x.conversation) throw new Fault(404, "Not found");
          const uid = actor?.userId;
          if (uid && publicActive.has(uid))
            throw new Fault(429, "visitor_busy");
          const times = (uid ? (visitors.get(uid) ?? []) : []).filter(
            (t) => now - t < limits.minute,
          );
          if (
            times.length >= limits.visitor ||
            ((!uid || !visitors.has(uid)) && visitors.size >= limits.entries)
          )
            throw new Fault(429, "visitor_limit");
          const requests = (ips.get(key) ?? []).filter(
            (t) => now - t < limits.hour,
          );
          if (
            requests.length >= limits.ip ||
            (!ips.has(key) && ips.size >= limits.entries)
          )
            throw new Fault(429, "ip_limit");
          if (publicActive.size >= limits.publicPool)
            throw new Fault(429, "widget_busy");
          if (
            !db
              .prepare(
                `INSERT INTO widget_usage VALUES(?,date('now'),1) ON CONFLICT(widget_id,day) DO UPDATE SET count=count+1 WHERE count<?`,
              )
              .run(w.id, w.daily_limit).changes
          )
            throw new Fault(429, "daily_limit");
          const a = actor ?? widget.visitor(w, token, true)!;
          const run = this.prepare(a, x, true);
          visitors.set(a.userId, [...times, now]);
          ips.set(key, [...requests, now]);
          return async (
            signal: AbortSignal,
            progress: (stage: string, title?: string) => void,
            point?: (index: number, text: string) => void,
          ) => widget.turn(w, await run(signal, progress, point));
        })
        .immediate();
    },
    prepare(a: Actor, input: unknown, visitor = false) {
      const uid = guard(a),
        {
          conversation,
          question,
          images: ids,
        } = z
          .object({
            conversation: z.string().uuid().optional(),
            question: z.string().trim().max(1000),
            images: z.array(z.string().uuid()).default([]),
          })
          .refine((x) => x.question || x.images.length)
          .parse(input);
      if (visitor !== (widgetId(db, a) != null) || (visitor && ids.length))
        throw new Fault(403, "Forbidden");
      const pool = visitor ? publicActive : active;
      const loaders = images.prepare(uid, ids);
      const id = conversation ?? randomUUID(),
        context = conversation ? memory(a, id) : undefined;
      if (conversation && !context?.messages.length)
        throw new Fault(404, "Not found");
      const times = (recent.get(uid) ?? []).filter(
        (t) => Date.now() - t < limits.minute,
      );
      if (
        !visitor &&
        (active.has(uid) ||
          active.size >= limits.staffPool ||
          times.length >= limits.staff)
      )
        throw new Fault(429, "Chat busy");
      pool.set(uid, id);
      if (!visitor) recent.set(uid, [...times, Date.now()]);
      return async (
        signal: AbortSignal,
        progress: (stage: string, title?: string) => void,
        point?: (index: number, text: string) => void,
      ) => {
        try {
          if (
            !process.env.LLM_MODEL ||
            !process.env.LLM_API_KEY ||
            !process.env.LLM_BASE_URL
          )
            return { status: "unconfigured", question };
          signal.throwIfAborted();
          const start = Date.now();
          const insert = db.prepare(
            `INSERT INTO chat_logs(conversation,user_id,question,status,result,latency_ms,tokens,cache_key,saved,trace,model,input_tokens,output_tokens) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          );
          const { key, hit } =
            context || ids.length
              ? { key: null, hit: undefined }
              : db
                  .transaction(() => {
                    const key = cacheKey(a, question);
                    const source = reusable(a, key);
                    if (!source) return { key, hit: undefined };
                    insert.run(
                      id,
                      uid,
                      question,
                      "answered",
                      source.result,
                      Date.now() - start,
                      0,
                      key,
                      source.saved ?? source.tokens ?? 0,
                      JSON.stringify({
                        ...JSON.parse(source.trace),
                        reused: true,
                      }),
                      null,
                      null,
                      null,
                    );
                    return { key, hit: history(a, id, 1)[0]! };
                  })
                  .immediate();
          if (hit) return hit;
          const messages = context
            ? await context.compact(signal, progress)
            : [];
          signal.throwIfAborted();
          const raw = rows("SELECT name FROM users WHERE id=?", guard(a))[0]
            ?.name?.normalize("NFKC")
            .replace(/[\s\p{Cc}]+/gu, " ")
            .trim();
          const name =
            raw && !raw.includes("@")
              ? Array.from<string>(raw).slice(0, 80).join("")
              : undefined;
          const r = await ask(
            a,
            question,
            messages,
            progress,
            signal,
            name,
            loaders,
            (index, text) => {
              guard(a);
              point?.(index, text);
            },
          );
          if ("failed" in r) return { status: "image_error", failed: r.failed };
          signal.throwIfAborted();
          guard(a);
          function cite(x: Row): Row {
            const doc = tools.read(a, x.slug);
            if (doc.status !== "published") throw new Error();
            return {
              ...x,
              title: doc.title,
              version: doc.version,
              heading: sections(doc.body_md).find((s) => s.anchor === x.anchor)
                ?.heading_path,
            };
          }
          const data =
            "error" in r
              ? { points: [], links: [] }
              : {
                  reply: "reply" in r ? r.reply : undefined,
                  points: r.points.map((p) => ({
                    ...p,
                    citations: p.citations.map(cite),
                  })),
                  links:
                    r.status === "unverified"
                      ? r.citations.map(cite).map(({ quote, ...link }) => link)
                      : [],
                  missing: "missing" in r ? r.missing : undefined,
                };
          const status = "error" in r ? "error" : r.status;
          db.transaction(() => {
            const result = insert.run(
              id,
              uid,
              question,
              status,
              JSON.stringify({ ...data, imageText: r.imageText }),
              r.latency_ms,
              r.usage.total_tokens,
              status === "answered" &&
                key &&
                cacheKey(a, question) === key &&
                !personalized(name, data.points)
                ? key
                : null,
              null,
              compactTrace(r),
              r.llmCalls ? r.provider.model : null,
              r.provider.input_tokens,
              r.provider.output_tokens,
            );
            images.attach(uid, ids, result.lastInsertRowid);
          }).immediate();
          return history(a, id, 1)[0]!;
        } finally {
          pool.delete(uid);
        }
      };
    },
  };
}
