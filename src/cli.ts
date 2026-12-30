import { agent } from "./core/ask.js";
import { open } from "./core/db.js";
import { embeddings } from "./core/embed.js";
import { core } from "./core/index.js";
import { localAdmin, importFolder, setup } from "./core/local.js";
import { id } from "./core/schema.js";
const db = open(),
  embed = embeddings(db),
  c = core(db, embed),
  [cmd, x, y, z] = process.argv.slice(2);
async function readPassword() {
  const { text } = await import("node:stream/consumers");
  return (await text(process.stdin)).replace(/\r?\n$/, "");
}
let a: ReturnType<typeof localAdmin>;
const commands: Record<string, () => unknown> = {
  activity: () => {
    const first = c.activity(a, {});
    return first.next
      ? [...first.entries, ...c.activity(a, { before: first.next }).entries]
      : first.entries;
  },
  reports: () => {
    if (x && x !== "all") throw Error("Usage: reports [all]");
    return c.chat
      .reports(a)
      .filter((r) => x === "all" || r.status === "new")
      .map((r) => c.chat.reportDetail(a, r.id));
  },
  "report-close": () => {
    if (!["fixed", "not_a_problem"].includes(y) || z === undefined)
      throw Error('Usage: report-close ID fixed|not_a_problem "resolution"');
    return c.chat.resolveReport(a, id.parse(x), { status: y, resolution: z });
  },
  ask: async () => {
    if (!x) throw Error('Usage: ask "question"');
    const result = await agent(c)(a, x);
    if ("error" in result) process.exitCode = 1;
    return result;
  },
  embed: () => {
    if (!embed) throw Error("Set EMBED_BASE_URL");
    return embed.fill();
  },
  password: async () => {
    await c.web.auth();
    return c.web.password(a, id.parse(x), await readPassword());
  },
  user: () => c.createUser(a, x, y, z),
  project: () => c.createProject(a, x, y, z),
  member: () => c.member(a, x, id.parse(y)),
  key: () => c.key(a, id.parse(x), y),
  revoke: () => c.revoke(a, id.parse(x)),
  import: () => importFolder(db, a, x),
  list: () => c.proposals(a),
  show: () => c.proposal(a, id.parse(x)),
  publish: () => c.publish(a, id.parse(x)),
  reject: () => c.reject(a, id.parse(x)),
  archive: () => c.archive(a, x),
  rebuild: () => c.rebuild(a),
};
try {
  if (cmd === "setup") {
    if (y !== undefined) throw Error("Usage: setup [EMAIL]");
    console.log(
      JSON.stringify(
        await setup(db, x, x === undefined ? undefined : await readPassword()),
      ),
    );
  } else {
    a = localAdmin(db);
    if (!Object.hasOwn(commands, cmd))
      throw Error("Commands: setup, " + Object.keys(commands).join(", "));
    console.log(JSON.stringify((await commands[cmd]()) ?? "OK", null, 2));
  }
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  db.close();
}
