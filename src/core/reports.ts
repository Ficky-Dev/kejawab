import type Database from "better-sqlite3";
import { z } from "zod";
import { imageIds } from "./chat-images.js";
import { log } from "./activity.js";
import { Fault, type Actor } from "./index.js";

type Row = Record<string, any>;

// Whitelist diagnostic fields: raw tool results contain entire SOP sections.
export function compactTrace(r: {
  trace: unknown[];
  llmCalls: number;
  error?: string;
}) {
  const steps: Row[] = [];
  const data = {
    model: process.env.LLM_MODEL?.slice(0, 512),
    llmCalls: r.llmCalls,
    error: r.error?.slice(0, 1500),
    steps,
  };
  for (const item of r.trace) {
    const { name, args, queries, result, rejected } = item as Row;
    const hits = Array.isArray(result) ? result : result?.sections;
    steps.push({
      name: ["prefetch", "search", "read_article", "answer"].includes(name)
        ? name
        : "unknown",
      queries:
        name === "prefetch"
          ? queries
          : name === "search" && typeof args?.query === "string"
            ? [args.query]
            : undefined,
      sections: hits?.map((x: Row) => x.id ?? `${x.slug}#${x.anchor}`),
      rejected: rejected ?? result?.rejected,
    });
    // Reserve room for the reused marker.
    if (JSON.stringify(data).length > 19980) {
      steps.pop();
      break;
    }
  }
  return JSON.stringify(data);
}

export function stopReuse(db: Database.Database, id: number) {
  db.prepare(
    `UPDATE chat_logs SET cache_key=NULL WHERE (cache_key,result)=(SELECT cache_key,result FROM chat_logs WHERE id=?)`,
  ).run(id);
}

export function reporting(
  db: Database.Database,
  guard: (a: Actor) => number,
  check: (a: Actor, p: "admin") => void,
  view: (a: Actor, row: Row) => Row,
) {
  const admin = (a: Actor) => {
    guard(a);
    check(a, "admin");
  };
  const open = db.prepare(
    "SELECT id FROM reports WHERE chat_id=? AND status='new'",
  );
  return {
    report(a: Actor, id: number, input: unknown) {
      const uid = guard(a);
      return db
        .transaction(() => {
          const row = db
            .prepare(
              "SELECT conversation FROM chat_logs WHERE id=? AND user_id=?",
            )
            .get(id, uid) as Row | undefined;
          if (!row) throw new Fault(404, "Not found");
          const { reason, note } = z
            .object({
              reason: z.enum([
                "wrong",
                "incomplete",
                "wrong_sop",
                "should_answer",
                "other",
              ]),
              note: z.string().max(2000).default(""),
            })
            .parse(input);
          const rows = db
            .prepare(
              "SELECT * FROM chat_logs WHERE user_id=? AND conversation=? AND id<=? ORDER BY id",
            )
            .all(uid, row.conversation, id) as Row[];
          const turns = rows.map((r) => {
            const { report, reported, ...visible } = view(a, r);
            return { ...visible, trace: JSON.parse(r.trace) };
          });
          const snapshot = JSON.stringify({ turns, reported: id });
          db.prepare(
            `INSERT INTO reports(chat_id,user_id,reason,note,snapshot) VALUES(?,?,?,?,?)
          ON CONFLICT(chat_id) WHERE status='new' DO UPDATE SET reason=excluded.reason,note=excluded.note,snapshot=excluded.snapshot`,
          ).run(id, uid, reason, note, snapshot);
          stopReuse(db, id);
          return { reported: true };
        })
        .immediate();
    },
    reportCount(a: Actor) {
      admin(a);
      return db
        .prepare("SELECT count(*) FROM reports WHERE status='new'")
        .pluck()
        .get() as number;
    },
    reports(a: Actor) {
      admin(a);
      return db
        .prepare(
          `SELECT r.id,u.name reporter,reason,note,status,r.created_at,closed_at,resolution,
        json_extract(snapshot,'$.turns[#-1].question') question
        FROM reports r JOIN users u ON u.id=r.user_id ORDER BY r.id DESC`,
        )
        .all() as Row[];
    },
    reportDetail(a: Actor, id: number) {
      admin(a);
      const row = db
        .prepare(
          "SELECT r.*,u.name reporter FROM reports r JOIN users u ON u.id=r.user_id WHERE r.id=?",
        )
        .get(id) as Row | undefined;
      if (!row) throw new Fault(404, "Not found");
      const current = db.prepare(
        `SELECT s.body_md,a.status,a.version FROM sections s JOIN articles a ON a.id=s.article_id WHERE a.slug=? AND s.anchor=?`,
      );
      const snapshot = JSON.parse(row.snapshot);
      for (const turn of snapshot.turns) {
        if (turn.id === row.chat_id) turn.images = imageIds(db, row.chat_id);
        for (const c of [
          ...turn.links,
          ...turn.points.flatMap((p: Row) => p.citations),
        ])
          c.current = current.get(c.slug, c.anchor) ?? null;
      }
      return { ...row, snapshot };
    },
    resolveReport(a: Actor, id: number, input: unknown) {
      admin(a);
      const { status, resolution } = z
        .object({
          status: z.enum(["new", "fixed", "not_a_problem"]),
          resolution: z.string().max(2000).default(""),
        })
        .parse(input);
      return db
        .transaction(() => {
          const row = db
            .prepare("SELECT chat_id,status FROM reports WHERE id=?")
            .get(id) as Row | undefined;
          if (!row) throw new Fault(404, "Not found");
          const reopen = status === "new";
          const existing = open.get(row.chat_id) as Row | undefined;
          if (reopen && existing && existing.id !== id)
            throw new Fault(409, "Already reported");
          db.prepare(
            `UPDATE reports SET status=?,resolution=?,closed_by=?,closed_at=CASE WHEN ?='new' THEN NULL ELSE CURRENT_TIMESTAMP END WHERE id=?`,
          ).run(
            status,
            reopen ? null : resolution,
            reopen ? null : a.userId,
            status,
            id,
          );
          if ((row.status === "new") !== reopen)
            log(
              db,
              a,
              reopen ? "report_reopened" : "report_closed",
              "report",
              id,
              "#" + id,
              { status },
            );
          return { id, status };
        })
        .immediate();
    },
  };
}
