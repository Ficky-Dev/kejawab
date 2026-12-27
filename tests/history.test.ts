import { test, expect } from "vitest";
import { open } from "../src/core/db.js";
import { core } from "../src/core/index.js";
import { compare, inspect, blockPairs, tableRows } from "../ui/compare.js";

test("compares tables by cell only when that is safe", () => {
  const head = "| Trip | Limit |\n| --- | --- |\n";
  expect(
    tableRows(
      head + "| Local | 150 |\n| Abroad | 40 |",
      head + "| Local | 175 |\n| Abroad | 40 |\n| Remote | 90 |",
    )?.slice(1),
  ).toEqual([
    [
      { a: "Local", b: "Local" },
      { a: "150", b: "175" },
    ],
    [
      { a: "Abroad", b: "Abroad" },
      { a: "40", b: "40" },
    ],
    [{ b: "Remote" }, { b: "90" }],
  ]);
  for (const [a, b] of [
    ["| A | 1 |", "| A | **1** |"],
    ["| A | [x](/a) |", "| A | [x](/b) |"],
    ["| A | 1 |", "| A | - 2 |"],
    ["| A | 1 |", "| A  |  1 |"],
  ])
    expect(tableRows(head + a, head + b)).toBeUndefined();
  expect(
    tableRows(head + "| A | 1 |", "| Trip |\n| --- |\n| A |"),
  ).toBeUndefined();
});
test("matches introduction, duplicates, moved and renamed headings", () => {
  const kinds = (a: string, b: string) => compare(a, b).map((r) => r.kind);
  expect(kinds("Hello\n# A\nx\n# A\ny", "Hi\n# A\nx\n# A\nz")).toEqual([
    "Changed",
    "",
    "Changed",
  ]);
  expect(kinds("# A\nx\n# B\ny", "# B\ny\n# A\nx")).toEqual(["Moved", "Moved"]);
  expect(kinds("# A\nx\n# B\ny", "# C\nx\n# D\nz")).toEqual([
    "Renamed",
    "Added",
    "Removed",
  ]);
  expect(kinds("# A\nx", "# **A**\nx")).toEqual(["Changed"]);
  expect(kinds("**Hello**", "Hello")).toEqual(["Changed"]);
  expect(kinds("[Open](/a)", "[Open](/b)")).toEqual(["Changed"]);
  expect(inspect("[Open](/a)").urls).toEqual(["/a"]);
  expect(blockPairs("- A", "- A\n- B")).toEqual([
    { a: "- A", b: "- A" },
    { b: "- B" },
  ]);
});

test("published history, permissions and restore", async () => {
  const db = open(":memory:");
  db.exec("INSERT INTO users(id,name,role) VALUES(1,'Reviewer','admin')");
  const api = core(db),
    admin = { role: "admin", userId: 1 } as const;
  const editor = {
    role: "editor",
    userId: api.createUser(admin, "edit@example.org", "Writer", "editor"),
  } as const;
  const viewer = {
    role: "viewer",
    userId: api.createUser(admin, "view@example.org", "Reader", "viewer"),
  } as const;
  const slug = "packing",
    project = "warehouse";
  api.createProject(admin, project, "Warehouse", "restricted");
  api.member(admin, project, editor.userId);
  const original = {
    slug,
    project,
    title: "Packing",
    body_md: "Cardboard",
    tags: ["box"],
    owner: "Ops",
    effective_date: "2026-02-01",
  };
  api.publish(admin, api.draft(editor, original).id);
  api.publish(
    admin,
    api.propose(
      editor,
      { slug, project, title: "Orders", body_md: "Plastic", tags: [] },
      1,
      "New material",
    ).id,
  );
  const rows = api.revisions(editor, slug);
  expect(rows.map((x) => x.reviewer)).toEqual(["Reviewer", "Reviewer"]);
  expect(rows[0]).not.toHaveProperty("body_md");
  expect(api.revision(editor, slug, 1)).toMatchObject(original);
  expect(() => api.revisions(viewer, slug)).toThrowError(
    expect.objectContaining({ status: 404 }),
  );
  expect(() => api.revision(viewer, slug, 1)).toThrowError(
    expect.objectContaining({ status: 404 }),
  );
  expect(api.recent(viewer)).toEqual([]);
  const key = api.authenticate(api.key(admin, editor.userId, "Agent").key);
  expect(() => api.restore(key, slug, 1, 2)).toThrow("Human only");
  expect(() => api.restore(editor, slug, 1, 1)).toThrowError(
    expect.objectContaining({ status: 409 }),
  );
  expect(api.restore(editor, slug, 1, 2)).toMatchObject({
    ...original,
    version: 3,
  });
  expect(api.revisions(editor, slug)[0]).toMatchObject({
    reviewer: "Writer",
    note: "Restored version 1",
  });
  expect(api.revision(editor, slug, 2).body_md).toBe("Plastic");
  expect(await api.search(editor, { query: "Cardboard" }, true)).toHaveLength(
    1,
  );
  expect(await api.search(editor, { query: "Plastic" }, true)).toHaveLength(0);
  expect(() => api.restore(editor, slug, 1, 3)).toThrow("Nothing to restore");
  for (let i = 3; i < 52; i++)
    api.publish(
      admin,
      api.edit(editor, { slug, base_version: i, body_md: "Box " + i }).id,
    );
  expect(api.recent(editor).map((r) => r.version)).toEqual(
    Array.from({ length: 50 }, (_, i) => 52 - i),
  );
  api.archive(admin, slug);
  expect(() => api.restore(admin, slug, 1, 52)).toThrow();
  expect(api.recent(admin)).toEqual([]);
  db.close();
});
