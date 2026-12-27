import type Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Fault, type Actor } from "./index.js";
import { imageType } from "./web.js";

export function imageIds(db: Database.Database, turn: number) {
  return db
    .prepare("SELECT id FROM chat_images WHERE chat_id=? ORDER BY position")
    .pluck()
    .all(turn) as string[];
}
export function chatImages(db: Database.Database, guard: (a: Actor) => number) {
  const dir = join(process.env.UPLOADS_DIR || "uploads", "chat");
  const missing = () => new Fault(404, "Not found");
  return {
    upload(a: Actor, data: Buffer) {
      const uid = guard(a),
        type = imageType(data),
        id = randomUUID();
      if (!type) throw new Fault(400, "Invalid image");
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, id), data, { flag: "wx" });
      try {
        db.prepare(
          "INSERT INTO chat_images(id,user_id,mime) VALUES(?,?,?)",
        ).run(id, uid, "image/" + type);
      } catch (e) {
        rmSync(join(dir, id), { force: true });
        throw e;
      }
      return { id };
    },
    get(a: Actor, id: string) {
      const mime = db
        .prepare(
          `SELECT mime FROM chat_images i WHERE id=? AND (user_id=? OR (? AND EXISTS(SELECT 1 FROM reports WHERE chat_id=i.chat_id)))`,
        )
        .pluck()
        .get(id, guard(a), Number(a.role === "admin")) as string;
      if (!mime) throw missing();
      try {
        return { mime, data: readFileSync(join(dir, id)) };
      } catch {
        throw missing();
      }
    },
    prepare(uid: number, ids: string[]) {
      if (new Set(ids).size !== ids.length) throw missing();
      return ids.map((id) => {
        const mime = db
          .prepare(
            "SELECT mime FROM chat_images WHERE id=? AND user_id=? AND chat_id IS NULL",
          )
          .pluck()
          .get(id, uid);
        if (!mime) throw missing();
        return () =>
          `data:${mime};base64,${readFileSync(join(dir, id), "base64")}`;
      });
    },
    attach(uid: number, ids: string[], turn: number | bigint) {
      ids.forEach((id, i) => {
        if (
          !db
            .prepare(
              "UPDATE chat_images SET chat_id=?,position=? WHERE id=? AND user_id=? AND chat_id IS NULL",
            )
            .run(turn, i, id, uid).changes
        )
          throw missing();
      });
    },
    sweep() {
      if (db.inTransaction) return;
      for (const id of db
        .prepare("SELECT id FROM discarded_images")
        .pluck()
        .all() as string[]) {
        try {
          rmSync(join(dir, id), { force: true });
        } catch {
          continue;
        }
        db.prepare("DELETE FROM discarded_images WHERE id=?").run(id);
      }
    },
  };
}
