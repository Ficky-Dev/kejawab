import type Database from "better-sqlite3";
import type { Actor } from "./index.js";
import { z } from "zod";

const groups = {
  sops: ["submitted", "published", "rejected", "restored", "archived"],
  users: [
    "user_created",
    "role_changed",
    "disabled",
    "enabled",
    "password_set",
    "password_changed",
  ],
  projects: ["project_created", "member_added", "member_removed"],
  keys: ["key_created", "key_revoked"],
  signins: ["signed_in", "signed_out", "sign_in_failed"],
  reports: ["report_closed", "report_reopened"],
  widgets: ["widget_created", "widget_updated", "widget_deleted"],
  exports: ["exported"],
} as const;
type Action = (typeof groups)[keyof typeof groups][number];
type DB = Database.Database;
export function userName(db: DB, id: number) {
  return db
    .prepare("SELECT name FROM users WHERE id=?")
    .pluck()
    .get(id) as string;
}
export function log(
  db: DB,
  a: Pick<Actor, "userId" | "apiKeyId" | "via"> | null,
  action: Action,
  type?: string,
  id?: number,
  label?: string,
  detail: object = {},
) {
  db.prepare(
    `INSERT INTO activity(user_id,actor,via,key_name,action,target_type,target_id,target_label,detail)
 VALUES(?,(SELECT name FROM users WHERE id=?),?,(SELECT name FROM api_keys WHERE id=?),?,?,?,?,?)`,
  ).run(
    a?.userId ?? null,
    a?.userId ?? null,
    a?.apiKeyId !== undefined ? "api_key" : (a?.via ?? "web"),
    a?.apiKeyId ?? null,
    action,
    type ?? null,
    id ?? null,
    label ?? null,
    JSON.stringify(detail),
  );
}
const filters = z.strictObject({
  person: z.coerce.number().int().positive().optional(),
  type: z.enum(Object.keys(groups) as (keyof typeof groups)[]).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  offset: z.coerce.number().int().min(-840).max(840).default(0),
  q: z.string().trim().max(500).optional(),
  before: z.coerce.number().int().positive().optional(),
});
type Row = Record<string, any>;
function rows(db: DB, input: unknown, csv: boolean) {
  const f = filters.parse(input),
    where: string[] = [],
    args: (string | number)[] = [];
  if (f.person) {
    where.push("user_id=?");
    args.push(f.person);
  }
  if (f.type) {
    const actions = groups[f.type];
    where.push(`action IN (${actions.map(() => "?").join(",")})`);
    args.push(...actions);
  }
  if (f.from) {
    where.push("created_at>=datetime(?,?)");
    args.push(f.from, `${-f.offset} minutes`);
  }
  if (f.to) {
    where.push("created_at<datetime(?,?,?)");
    args.push(f.to, "+1 day", `${-f.offset} minutes`);
  }
  if (f.q) {
    where.push("instr(lower(target_label),lower(?))>0");
    args.push(f.q);
  }
  if (f.before && !csv) {
    where.push("id<?");
    args.push(f.before);
  }
  return db
    .prepare(
      `SELECT * FROM activity ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`,
    )
    .all(...args, csv ? 50001 : 51) as Row[];
}
export function activity(db: DB, input: unknown) {
  const list = rows(db, input, false);
  const next = list.length > 50 ? list[49].id : null;
  return {
    entries: list
      .slice(0, 50)
      .map((r): Row => ({ ...r, detail: JSON.parse(r.detail) })),
    next,
  };
}
function line(values: unknown[]) {
  return values
    .map(
      (v) =>
        '"' +
        String(v ?? "")
          .replace(/^[=+\-@\t\r]/, "'$&")
          .replaceAll('"', '""') +
        '"',
    )
    .join(",");
}
export function exportActivity(db: DB, a: Actor, input: unknown) {
  return db
    .transaction(() => {
      const list = rows(db, input, true),
        columns = [
          "id",
          "created_at",
          "user_id",
          "actor",
          "via",
          "key_name",
          "action",
          "target_type",
          "target_id",
          "target_label",
          "detail",
        ];
      const out = [
        line(columns),
        ...list.slice(0, 50000).map((r) => line(columns.map((c) => r[c]))),
      ];
      if (list.length > 50000)
        out.push(
          line([
            "Export limited to the latest 50,000 matching entries. Narrow the filters to see earlier entries.",
          ]),
        );
      log(db, a, "exported", undefined, undefined, undefined, {
        rows: Math.min(list.length, 50000),
      });
      return "\uFEFF" + out.join("\r\n") + "\r\n";
    })
    .immediate();
}
