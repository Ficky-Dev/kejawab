import { fake, chatFlow, mobileChat } from "./flow.js";
import { test, expect } from "@playwright/test";
import { spawn, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import Database from "better-sqlite3";
const base = "http://127.0.0.1:36792",
  dir = mkdtempSync(tmpdir() + "/kb-"),
  env = {
    ...process.env,
    DB_PATH: dir + "/kb.db",
    UPLOADS_DIR: dir,
    PORT: "36792",
    BASE_URL: base,
    EMBED_BASE_URL: "",
    LLM_BASE_URL: "http://127.0.0.1:36793",
    LLM_API_KEY: "fake-test-key",
    LLM_MODEL: "test",
    LLM_SUPPORT_CHECK: "on",
    BETTER_AUTH_SECRET: "abcde1234567890-abcde1234567890-test",
  };
let server: ReturnType<typeof spawn>;
test.beforeAll(async () => {
  fake.listen(36793, "127.0.0.1");
  const cli = (...args: string[]) =>
    execFileSync(process.execPath, ["dist/src/cli.js", ...args], {
      env,
      input: "example-pass",
    })
      .toString()
      .trim();
  cli("project", "people", "People", "public");
  cli("project", "private", "Private", "restricted");
  for (const role of ["admin", "editor", "viewer"])
    cli("password", cli("user", role + "@example.org", role, role));
  if (process.env.ACTIVITY_SHOTS) {
    const db = new Database(env.DB_PATH);
    db.exec(`INSERT INTO activity(id,created_at,actor,action,target_label,via,key_name,detail) VALUES
    (-4,datetime('now','-3 days'),'Andi','project_created','Operations','web',NULL,'{"visibility":"restricted"}'),
    (-3,datetime('now','-2 days'),'Sari','member_added','Finance','web',NULL,'{"name":"Dewi"}'),
    (-2,datetime('now','-1 day'),'Dewi','published','Travel expenses','web',NULL,'{"version":3}'),
    (-1,datetime('now','-1 day'),'Sari','submitted','Warehouse safety','api_key','SOP assistant','{}')`);
    db.close();
  }
  server = spawn(process.execPath, ["dist/src/server.js"], {
    env,
    stdio: "inherit",
  });
  await expect
    .poll(() =>
      fetch(base + "/healthz")
        .then((r) => r.status)
        .catch(() => 0),
    )
    .toBe(200);
});
test.afterAll(() => {
  fake.close();
  server?.kill();
  rmSync(dir, { recursive: true, force: true });
});
for (const [locale, lang, name] of [
  ["id-ID", "id", "Masuk"],
  ["en-US", "en", "Sign in"],
]) {
  test(`sign-in language defaults to ${locale}`, async ({ browser }) => {
    const context = await browser.newContext({
      locale,
      viewport: { width: 390, height: 844 },
    });
    try {
      const page = await context.newPage();
      await page.goto(base);
      await expect(
        page.getByRole("button", { name, exact: true }),
      ).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("lang", lang);
      if (lang === "id") {
        await page.getByRole("button", { name: "Bahasa", exact: true }).click();
        await expect(
          page.getByRole("button", { name: "Sign in" }),
        ).toBeVisible();
        await page
          .getByRole("button", { name: "Language", exact: true })
          .click();
        await expect(page.getByRole("button", { name: "Masuk" })).toBeVisible();
      }
    } finally {
      await context.close();
    }
  });
}
test("publish, search, propose and review", async ({ page, browser }) => {
  test.setTimeout(90000);
  page.on("pageerror", (e) => console.error(e.message));
  page.on("dialog", (d) => {
    console.log(d.message());
    return d.accept();
  });
  const finish = page.getByRole("button", { name: "Finish", exact: true });
  const click = async (name: string) => {
    if (name.includes("Markdown") || name === "Back to normal editor") {
      await page.getByRole("button", { name: "More", exact: true }).click();
      return page.getByRole("menuitem", { name }).click();
    }
    return page.getByRole("button", { name, exact: true }).click();
  };
  const login = async (role: string) => {
    await page.context().clearCookies();
    await page.goto(base);
    await page.getByLabel("Email").fill(role + "@example.org");
    await page.getByLabel("Password").fill("example-pass");
    await click("Sign in");
    await expect(page.locator("aside nav a")).toHaveText([
      "Articles",
      "Recent changes",
      ...(role === "viewer" ? [] : [role === "admin" ? /^Manage/ : "Review"]),
    ]);
    if (role !== "admin") {
      await expect(page.locator('a[href="/?page=reports"]')).toHaveCount(0);
      for (const path of ["reports", "reports/1"]) {
        expect((await page.request.get(base + "/api/" + path)).status()).toBe(
          403,
        );
      }
      await expect(page.locator('a[href="/?page=statistics"]')).toHaveCount(0);
      expect((await page.request.get(base + "/api/statistics")).status()).toBe(
        403,
      );
    }
  };
  const shots = async (name: string) => {
    if (!process.env.SHOTS) return;
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 900 });
      for (const mode of ["light", "dark"]) {
        await page.evaluate(
          (mode) => (document.documentElement.dataset.theme = mode),
          mode,
        );
        await page.screenshot({
          path: `${process.env.SHOTS}/${name}-${width}-${mode}.png`,
          fullPage: true,
        });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(
      () => (document.documentElement.dataset.theme = "light"),
    );
  };
  await login("admin");
  await shots("empty");
  const account = page.getByRole("button", { name: "Account" });
  await account.press("Enter");
  await expect(page.getByRole("menuitem", { name: "Language" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("menuitemradio", { name: "Light" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await page.addInitScript(() =>
    new MutationObserver((_, o) => {
      if (document.documentElement?.dataset.theme) {
        document.documentElement.dataset.firstTheme =
          document.documentElement.dataset.theme;
        o.disconnect();
      }
    }).observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ["data-theme"],
    }),
  );
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute(
    "data-first-theme",
    "dark",
  );
  await account.click();
  await page.getByRole("menuitemradio", { name: "Light" }).click();
  await page.locator("main h1").click();
  await expect(page.getByRole("menu")).not.toBeVisible();
  await click("Collapse sidebar");
  await page.reload();
  await expect(page.getByLabel("Expand sidebar")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator("aside")).toHaveCSS("width", "56px");
  await account.click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Search" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 360, height: 800 });
  const menu = page.getByRole("button", { name: "Menu" });
  await menu.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("dialog :focus")).toHaveCount(1);
  await expect(page.locator("aside nav").getByText("Manage")).toBeVisible();
  await expect(page.locator("aside")).toHaveCSS("width", "248px");
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  await expect(page.locator("dialog:has(aside)")).not.toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    360,
  );
  await menu.click();
  await page.getByRole("link", { name: "Articles" }).click();
  await expect(page.locator("dialog:has(aside)")).not.toBeVisible();
  await page.setViewportSize({ width: 1280, height: 800 });
  await click("Expand sidebar");
  await page.getByRole("link", { name: "New article" }).click();
  await expect(finish).toBeEnabled();
  const details = page.locator(".metadata");
  await expect(details).toHaveAttribute("aria-expanded", "false");
  const starter = page.getByText("Start from a PDF");
  await expect(starter).toBeVisible();
  const body = page.locator(".ProseMirror").first();
  expect((await body.boundingBox())!.y).toBeLessThan(320);
  await body.fill("Test");
  await expect(starter).toBeHidden();
  await body.fill("");
  await expect(starter).toBeVisible();
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && !r.url().endsWith("/api/widgets/notice"))
      requests.push(r.url());
  });
  await finish.click();
  await expect(page.getByRole("alert")).toHaveText("Enter a title.");
  await expect(page.getByLabel("Title")).toBeFocused();
  await expect(page.getByLabel("Title")).toHaveAccessibleDescription(
    "Enter a title.",
  );
  await page.getByLabel("Title").fill("Visitor access");
  await expect(starter).toBeHidden();
  await page.getByLabel("Title").press("Enter");
  await expect(body).toBeFocused();
  await finish.click();
  const content = page.locator(".ProseMirror").first();
  await expect(content).toBeFocused();
  await expect(content).toHaveAccessibleDescription(
    "Write some content for the article.",
  );
  expect(requests).toEqual([]);
  await details.click();
  const project = page.getByLabel("Project", { exact: true });
  await project.selectOption("private");
  await expect(project).toHaveAccessibleDescription(
    "Only members of this project and admins can read it.",
  );
  await project.selectOption("people");
  await expect(project).toHaveAccessibleDescription(
    "Everyone who can sign in can read it.",
  );
  await page.getByLabel("Owner").fill("Office team");
  await page.getByLabel("Tags").fill("security, office");
  await expect(details).toContainText(
    "People · Office team · #security · #office",
  );
  await expect(page.locator(".ProseMirror").first()).toBeVisible();
  await click("Edit as Markdown");
  await page
    .getByLabel("Content", { exact: true })
    .fill(
      "## Arrival\n\nWelcome visitors at reception.\n\n## Identification\n\nAll guests must wear a badge.",
    );
  await page
    .getByRole("button", { name: "More", exact: true })
    .press("ArrowDown");
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Add image" }).press("Enter");
  await (
    await picker
  ).setFiles({
    name: "photo.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/ScL5WQAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await expect(page.locator("#article-content")).toHaveValue(/images/);
  const owner = page.getByLabel("Owner");
  const effectiveDate = page.getByLabel("Effective date");
  const reminder = page.locator(".finish-reminder");
  const finishDialog = page.getByRole("dialog", { name: "Finish article" });
  await finish.click();
  await expect(finishDialog.getByRole("heading")).toBeFocused();
  await expect(reminder).toContainText("Effective date is empty.");
  await page.keyboard.press("Escape");
  await expect(finish).toBeFocused();
  await owner.fill("   ");
  await details.click();
  await finish.click();
  await expect(reminder).toContainText("Owner and effective date are empty.");
  await click("Fill in");
  await expect(details).toHaveAttribute("aria-expanded", "true");
  await expect(effectiveDate).toBeFocused();
  await effectiveDate.fill("2026-01-01");
  await details.click();
  await finish.click();
  await expect(reminder).toContainText("Owner is empty.");
  await click("Fill in");
  await expect(details).toHaveAttribute("aria-expanded", "true");
  await expect(owner).toBeFocused();
  await owner.fill("Office team");
  await finish.click();
  await expect(finishDialog.locator(".finish-reminders")).toHaveCount(0);
  await finishDialog
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(finishDialog).toBeHidden();
  await expect(finish).toBeFocused();
  await finish.click();
  await click("Publish now");
  await expect(page.locator("article img")).toBeVisible();
  await shots("article");
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    storageState: await page.context().storageState(),
  });
  try {
    await mobileChat(await phone.newPage(), base);
  } finally {
    await phone.close();
  }
  await chatFlow(page, shots, () => {
    const db = new Database(env.DB_PATH);
    try {
      db.exec(`WITH RECURSIVE sample(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM sample WHERE i<48)
        INSERT INTO chat_logs(conversation,user_id,question,status,result,latency_ms,feedback,tokens,saved,model,input_tokens,output_tokens,created_at)
        SELECT 'sample-'||i,(SELECT id FROM users WHERE email='admin@example.org'),'Where do guests sign in?',
          CASE WHEN i%7=0 THEN 'partial' ELSE 'answered' END,'{"points":[],"links":[]}',
          1300+i*35, CASE WHEN i%7=0 THEN 'down' WHEN i%3=0 THEN 'up' END,
          CASE WHEN i%5=0 THEN 0 ELSE 2220+i*23 END,
          CASE WHEN i%5=0 THEN 2220+i*23 END,
          CASE WHEN i%5=0 THEN NULL WHEN i%3=0 THEN 'gemini-2.5-flash' ELSE 'gemini-2.5-flash-lite' END,
          CASE WHEN i%5!=0 THEN 2100+i*23 END,CASE WHEN i%5!=0 THEN 120 END,
          datetime('now','-'||(i*i%11%6+1)||' days') FROM sample;
        INSERT INTO import_logs(model,tokens,input_tokens,output_tokens,created_at) VALUES
          ('gemini-2.5-flash',185000,169000,16000,datetime('now','-2 days')),
          ('gemini-2.5-flash',94200,81300,12900,datetime('now','-5 days'));`);
    } finally {
      db.close();
    }
  });
  await expect(
    page.getByRole("button", { name: "Search", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  const search = page.getByRole("searchbox");
  await expect(search).toBeFocused();
  const stale = "**/api/search?query=obsolete";
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(stale, async (route) => {
    await gate;
    await route
      .fulfill({ json: [{ title: "Old result", url: "/old" }] })
      .catch(() => {});
  });
  const started = page.waitForRequest(stale);
  await search.fill("obsolete");
  await started;
  const cancelled = page.waitForEvent("requestfailed", (r) =>
    r.url().endsWith("query=obsolete"),
  );
  await search.fill("badge");
  const first = page.getByRole("option").first();
  await expect(first).toContainText("Visitor access");
  release();
  await cancelled;
  await page.unrouteAll({ behavior: "wait" });
  await expect(first).toContainText("Visitor access");
  await search.press("ArrowUp");
  await expect(page.getByRole("option", { selected: true })).toHaveText(
    "Show all results",
  );
  await search.press("Enter");
  await expect(page.locator(".hit")).toBeVisible();
  await shots("search");
  await page.locator(".hit").click();
  await expect(page).toHaveURL(/visitor-access#identification/);
  await expect(page.locator(":target")).toHaveText("Identification");
  await page.getByRole("link", { name: "Articles", exact: true }).click();
  const filters = page.locator(".article-filters");
  await filters.getByLabel("Project").selectOption("people");
  await expect(page).toHaveURL(/\?project=people$/);
  await filters.getByLabel("Tags").selectOption("office");
  await expect(page).toHaveURL(/\?project=people&tag=office$/);
  await expect(page.locator(".hit")).toContainText("Visitor access");
  await filters.getByLabel("Project").selectOption("");
  await expect(page).toHaveURL(/\?tag=office$/);
  await filters.getByLabel("Tags").selectOption("");
  await expect(page).toHaveURL(/\?page=browse$/);
  await login("viewer");
  await page.getByLabel("Ask a question").fill("What must guests wear?");
  await click("Ask");
  await click("Report a problem");
  await expect(
    page.getByRole("button", { name: "Send report" }),
  ).toBeDisabled();
  await page.getByLabel("The answer is incomplete").check();
  await page
    .getByLabel("What should the answer be?")
    .fill("Should visitors return the badge when they leave?");
  const capture = async (name: string) => {
    if (process.env.REPORT_SHOTS)
      await page.screenshot({
        path: `${process.env.REPORT_SHOTS}/${name}.png`,
        fullPage: true,
      });
  };
  const phoneShot = async (name: string) => {
    if (!process.env.REPORT_SHOTS) return;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => (localStorage.lang = "id"));
    await page.reload();
    if (name === "dialog") await click("Laporkan masalah");
    else await page.getByText("Detail teknis").click();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await capture(name + "-phone");
    await page.evaluate(() => (localStorage.lang = "en"));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.reload();
  };
  await capture("dialog");
  await phoneShot("dialog");
  if (process.env.REPORT_SHOTS) {
    await click("Report a problem");
    await page.getByLabel("The answer is incomplete").check();
    await page
      .getByLabel("What should the answer be?")
      .fill("Should visitors return the badge when they leave?");
  }
  await click("Send report");
  await expect(page.getByRole("button", { name: "Reported" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Reported" })).toBeVisible();
  await login("editor");
  await expect(page.getByRole("link", { name: "Activity log" })).toHaveCount(0);
  await page.getByRole("link", { name: "Articles", exact: true }).click();
  await page.locator(".hit").click();
  await page.getByText("Edit", { exact: true }).click();
  await expect(finish).toBeEnabled();
  await expect(details).toHaveAttribute("aria-expanded", "false");
  await shots("editor");
  await page
    .locator(".ProseMirror p")
    .filter({ hasText: "All guests" })
    .click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Return it before leaving.");
  await finish.click();
  await click("Send for review");
  await expect(page.getByText("Publish", { exact: true })).toBeVisible();
  await login("admin");
  const manage = page.getByRole("link", { name: "Manage" });
  await manage.click();
  await expect(manage).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("navigation", { name: "Manage" }).locator("a"),
  ).toHaveText([
    "Review",
    /^Reports/,
    "Answer gaps",
    "Statistics",
    "Widgets",
    "Activity log",
    "Users & projects",
  ]);
  await expect(page.locator(".changes")).toContainText("Return it");
  await expect(page.locator(".changes del")).toHaveCount(0);
  expect(
    (await page.locator(".changes ins").allTextContents()).join("").trim(),
  ).toBe("Return it before leaving.");
  await shots("review");
  await click("Publish");
  await expect(page.getByText("Nothing to review")).toBeVisible();
  const reports = page.locator('a[href="/?page=reports"]').first();
  await expect(reports.locator(".chip")).toHaveText("1");
  await expect(manage.locator(".chip")).toHaveText("1");
  await reports.click();
  await expect(page.locator("main .hit")).toContainText("viewer");
  await capture("list");
  await page.locator("main .hit").click();
  await expect(page.locator("main")).toContainText("Should visitors return");
  await page.getByText("Technical details").click();
  await capture("detail");
  await phoneShot("detail");
  await page.getByLabel("What was done").fill("Updated the visitor SOP.");
  await click("Mark as fixed");
  await expect(page.getByText("No reports here yet.")).toBeVisible();
  await expect(reports.locator(".chip")).toHaveCount(0);
  await expect(manage.locator(".chip")).toHaveCount(0);
  await page.goto(base + "/?page=edit");
  await expect(page.locator(".ProseMirror").first()).toBeVisible();
  const fixtures: Record<string, string> = {
    table: "| A | B |\n|---|---|\n| a | b |",
    nested: "- a\n  - b",
    code: "```ts\nlet i = 1\n```",
    callout: "> [!WARNING]\n> Stop",
    image: "![x](/api/images/x)",
    link: "[x](https://example.org)",
    comment: "<!-- private -->",
    html: "A <b>word</b>",
  };
  for (const f of readdirSync("samples"))
    fixtures[f] = readFileSync("samples/" + f, "utf8")
      .split("---\n")
      .slice(2)
      .join("---\n");
  for (const [name, md] of Object.entries(fixtures)) {
    if (!(await page.locator("#article-content").count()))
      await click("Edit as Markdown");
    await page.locator("#article-content").fill(md);
    await click("Back to normal editor");
    await expect(finish).toBeEnabled();
    console.log(
      "Checked",
      name,
      (await page.locator(".rich[data-normalized=true]").count())
        ? "normalized"
        : "",
    );
    if (await page.locator("#article-content").count()) {
      console.log("Raw fallback:", name);
      await expect(page.locator("#article-content")).toHaveValue(md);
    } else {
      await click("Edit as Markdown");
      await expect(page.locator("#article-content")).toHaveValue(md);
    }
  }
  await login("viewer");
  await expect(page.getByText("Private")).toHaveCount(0);
  await page.getByRole("link", { name: "Articles", exact: true }).click();
  await expect(page.locator(".hit")).toBeVisible();
});

test("admin activity log on desktop and phone", async ({ page }) => {
  await page.goto(base);
  await page.getByLabel("Email").fill("admin@example.org");
  await page.getByLabel("Password").fill("example-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Email")).toHaveCount(0);
  const post = async (path: string, data: object) => {
    const r = await page.request.post(base + "/api/" + path, {
      headers: { Origin: base },
      data,
    });
    expect(r.ok()).toBeTruthy();
    return r.json();
  };
  const id = await post("web/user", {
    email: "budi@example.org",
    name: "Budi",
    role: "viewer",
  });
  await post(`users/${id}/update`, { role: "editor", active: true });
  const proposal = await post("proposals", {
    slug: "visitor-log",
    project: "people",
    title: "Visitor access rules",
    body_md: "Check in at reception.",
  });
  await post("web/publish", { id: proposal.id });
  const shots = process.env.ACTIVITY_SHOTS;
  const shot = async (name: string) => {
    if (!shots) return;
    await page.waitForTimeout(600);
    await page.screenshot({
      path: `${shots}/activity${name}.png`,
      fullPage: true,
    });
  };
  await page.getByRole("link", { name: "Manage" }).click();
  await page.getByRole("link", { name: "Activity log" }).click();
  const published = page.getByText(
    "admin published Visitor access rules (version 1)",
  );
  await expect(published).toBeVisible();
  await expect(
    page.getByText("admin changed Budi's role from Viewer to Editor"),
  ).toBeVisible();
  await shot("");
  await page.getByLabel("Person").selectOption({ label: "Local CLI" });
  await expect(published).toHaveCount(0);
  await expect(page.locator(".activity-entry").first()).toContainText(
    "Local CLI",
  );
  await page.getByLabel("Person").selectOption("");
  await expect(published).toBeVisible();
  await page.setViewportSize({ width: 390, height: 850 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await shot("-phone");
  if (shots) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(
      () => (document.documentElement.dataset.theme = "dark"),
    );
    await shot("-dark");
    await page.evaluate(() => (localStorage.lang = "id"));
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Log aktivitas" }),
    ).toBeVisible();
    await shot("-id");
  }
});
test("paste images with surrounding text", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await page.goto(base);
  await page.getByLabel("Email").fill("admin@example.org");
  await page.getByLabel("Password").fill("example-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Email")).toHaveCount(0);
  await page.goto(base + "/?page=edit");
  await page.locator("#article-title").fill("Image paste");
  const editor = page.locator(".ProseMirror").first();
  const publish = page.getByRole("button", { name: "Finish", exact: true });
  const more = page.getByRole("button", { name: "More", exact: true });
  const markdown = page.getByText("Edit as Markdown", { exact: true });
  await expect(publish).toBeEnabled();
  const png = await page.evaluate(() =>
    [1, 2].map((width) => {
      const c = document.createElement("canvas");
      c.width = width;
      c.height = 1;
      return c.toDataURL();
    }),
  );
  async function paste(
    html = "",
    file = false,
    rtf = "",
    text = "",
    drop = false,
  ) {
    await editor.focus();
    await editor.evaluate(
      (el, { html, file, rtf, text, png, drop }) => {
        const d = new DataTransfer();
        if (html) d.setData("text/html", html);
        if (text) d.setData("text/plain", text);
        if (rtf) d.setData("text/rtf", rtf);
        if (file)
          d.items.add(
            new File(
              [
                Uint8Array.from(atob(png.split(",")[1]), (c) =>
                  c.charCodeAt(0),
                ),
              ],
              "shot.png",
              { type: "image/png" },
            ),
          );
        el.dispatchEvent(
          drop
            ? new DragEvent("drop", {
                dataTransfer: d,
                bubbles: true,
                cancelable: true,
                clientX: -1,
                clientY: -1,
              })
            : new ClipboardEvent("paste", {
                clipboardData: d,
                bubbles: true,
                cancelable: true,
              }),
        );
      },
      { html, file, rtf, text, png: png[0], drop },
    );
  }
  const word =
    '<p>Before<img src="file:///C:/one.png">Middle<img src="file:///C:/two.png">After</p>';
  const requests: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") requests.push(r.url());
  });
  await paste(word);
  await expect(editor).toContainText("Before [Image could not be pasted.");
  await expect(editor).toContainText("Middle");
  await expect(editor).toContainText("After");
  {
    await publish.click();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#save-error")).toContainText(
      "Some pasted images",
    );
  }
  expect(
    requests.filter((url) => !url.endsWith("/api/widgets/notice")),
  ).toEqual([]);
  await editor.fill("");
  // Copied from an article on this site, with Word-style wrapped source lines.
  await paste(
    `<h2>Tujuan</h2>\n<p>Baris\n  pertama</p>\n<p><img src="${base}/api/images/own.png"></p>\n<ol>\n<li>Satu</li>\n<li>Dua</li>\n</ol>`,
  );
  await more.click();
  await markdown.click();
  await expect(page.locator("#article-content")).toHaveValue(
    /^## Tujuan\n\nBaris pertama\n\n!\[.*?\]\(\/api\/images\/own\.png\)\n\n1\. Satu\n2\. Dua\n*$/,
  );
  await more.click();
  await page.getByText("Back to normal editor", { exact: true }).click();
  await expect(publish).toBeEnabled();
  await editor.fill("");
  await page.route("**/api/uploads/*", (r) => r.fulfill({ status: 400 }), {
    times: 1,
  });
  await paste("", true);
  await expect(editor).toContainText("Image could not be pasted");
  await expect(markdown).toBeEnabled();
  await editor.fill("");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    "**/api/uploads/*",
    async (r) => {
      await gate;
      await r.continue();
    },
    { times: 1 },
  );
  await paste('<img src="https://example.org/remote.png">', true);
  await expect(markdown).toBeDisabled();
  await expect(page.locator("#article-project")).toBeDisabled();
  await expect(page.locator("input[accept*=pdf]")).toBeDisabled();
  await expect(publish).toBeDisabled();
  await page.keyboard.type("Typed");
  release();
  await expect(markdown).toBeEnabled();
  const rtf =
    String.raw`{\rtf1` +
    png
      .map(
        (p) =>
          String.raw`{\pict\pngblip ${Buffer.from(p.split(",")[1], "base64").toString("hex")}}{\nonshppict{\pict\pngblip aa}}`,
      )
      .join("") +
    "}";
  await paste(
    word.replace(
      "Before",
      'Before<!--[if gte vml 1]><v:imagedata src="file:///C:/one.png"/><![endif]-->',
    ),
    false,
    rtf,
  );
  await expect(markdown).toBeEnabled();
  await paste(`<img src="${png[0]}">`);
  await expect(markdown).toBeEnabled();
  await paste(`<img src="${png[0]}">`, false, "", "", true);
  await expect(markdown).toBeEnabled();
  await paste("", true);
  await expect(markdown).toBeEnabled();
  await page.locator("input[accept='image/*']").setInputFiles({
    name: "chosen.png",
    mimeType: "image/png",
    buffer: Buffer.from(png[0].split(",")[1], "base64"),
  });
  await expect(editor.locator('img[src^="/api/images/"]')).toHaveCount(7);
  await expect(markdown).toBeEnabled();
  await paste("", false, "", "Plain");
  await paste(
    "<table><tr><th>Name</th></tr><tr><td>Table value</td></tr></table>",
  );
  await more.click();
  await markdown.click();
  const raw = page.locator("#article-content");
  const md = await raw.inputValue();
  expect(md).not.toMatch(/base64|file:|remote.png|could not be pasted/);
  expect(md.match(/\/api\/images\//g)).toHaveLength(7);
  expect(md).toMatch(
    /Typed[\s\S]*Before!\[.*?\]\(\/api\/images\/.*?\)Middle!\[.*?\]\(\/api\/images\/.*?\)After/,
  );
  expect(md).toContain("Plain");
  expect(md).toContain("Table value");
  await raw.fill(md + "\n\n![][x]\n\n[x]: https://example.org/x");
  await publish.click();
  await expect(raw).toHaveAttribute("aria-invalid", "true");
  await raw.fill(md);
  await expect(page.locator("#save-error")).toHaveCount(0);
  await publish.click();
  await page.getByRole("button", { name: "Publish now" }).click();
  await page.waitForURL("**/a/image-paste");
  await expect
    .poll(() =>
      page
        .locator('img[src^="/api/images/"]')
        .evaluateAll((images) =>
          images.map((i) => (i as HTMLImageElement).naturalWidth),
        ),
    )
    .toEqual([1, 1, 2, 1, 1, 1, 1]);
});

for (const width of [1280, 390])
  test(`read and restore history at ${width}px`, async ({ page }) => {
    const mobile = width === 390,
      slug = mobile ? "travel-field" : "travel-office",
      url = base + "/a/" + slug;
    const check = async (name = "") => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      if (
        name &&
        process.env.HISTORY_SHOTS &&
        (!mobile || ["changed", "history", "recent"].includes(name))
      ) {
        await page.waitForTimeout(600);
        await page.screenshot({
          path: `${process.env.HISTORY_SHOTS}/${name}${mobile ? "-phone" : ""}.png`,
          fullPage: true,
        });
      }
    };
    await page.setViewportSize({ width, height: 900 });
    await page.goto(base);
    await page.getByLabel("Email").fill("editor@example.org");
    await page.getByLabel("Password").fill("example-pass");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByLabel("Email")).toHaveCount(0);
    const post = async (data: object, path = "proposals") => {
      const response = await page.request.post(base + "/api/" + path, {
        headers: { Origin: base },
        data,
      });
      expect(response.ok()).toBeTruthy();
      return response.json();
    };
    const body = `Use this checklist after a business trip.\n\n## Deadline\nSubmit your claim within 7 days of returning.\n\n## Attachments\n- Original receipts\n- Travel approval\n\n## Meal allowance\n| Trip | Daily limit |\n| --- | --- |\n| Domestic | Rp150,000 |\n| Overseas | USD 40 |\n\n## Payment\nFinance transfers payments on Fridays.`;
    const first = await post({
      slug,
      project: "people",
      title: mobile ? "Field travel expenses" : "Office travel expenses",
      owner: "Finance",
      effective_date: "2026-05-01",
      body_md: body,
    });
    await post({ id: first.id }, "web/publish");
    await post({
      slug,
      base_version: 1,
      body_md:
        body
          .replace("7 days", "5 days")
          .replace("Travel approval", "Travel approval\n- Boarding pass")
          .replace("150,000", "175,000") +
        "\n\n## Late claims\nAsk your **manager** for written approval.",
      note: "Updated meal limit and submission deadline",
    });
    await page.goto(base + "/?page=review");
    const review = page
      .locator("section")
      .filter({ hasText: "Boarding pass" })
      .last();
    await expect(review.locator("ins").first()).toBeVisible();
    await check("review");
    await review.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(review).toHaveCount(0);
    await page.goto(url);
    await page.locator(".changeLink").press("Enter");
    await expect(page.locator("del").first()).toHaveText("7");
    await expect(page.locator("ins").first()).toHaveText("5");
    await check("changed");
    if (!mobile) {
      await page.emulateMedia({ colorScheme: "dark" });
      await check("changed-dark");
      await page.emulateMedia({ colorScheme: "light" });
    }
    await page.getByText("View current version").click();
    await page.getByText("History", { exact: true }).click();
    await check("history");
    await page.getByText("Read this version").last().click();
    await expect(page.locator(".versionBanner")).toContainText(
      "Old version · v1",
    );
    await check("old-version");
    await page.getByText("View current version").click();
    await page.getByText("History", { exact: true }).click();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.locator("dialog.restore")).toContainText(
      "Nothing is deleted",
    );
    await check("restore");
    await page.locator("dialog.restore .primary").click();
    await expect(page.locator("dialog.restore")).not.toBeVisible();
    await expect(page.locator("article")).toContainText("7 days");
    await page.goto(base + "/?page=changes");
    await expect(page.locator(".versionEntry").first()).toContainText(
      "Restored version 1",
    );
    await check("recent");
  });

test("import and publish a PDF on mobile", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base);
  await page.getByLabel("Email").fill("editor@example.org");
  await page.getByLabel("Password").fill("example-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Email")).toHaveCount(0);
  await page.goto(base + "/?page=edit");
  const pdf = page.locator("input[accept*=pdf]");
  await expect(pdf).toBeEnabled();
  await page.locator(".metadata").click();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.locator(".metadata").click();
  await page.getByRole("button", { name: "More", exact: true }).click();
  const picker = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Import PDF" }).press("Enter");
  await (
    await picker
  ).setFiles({
    name: "sop.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4"),
  });
  await expect(page.getByLabel("Title")).toHaveValue(/SOP.COF/);
  await expect(page.getByLabel("Effective date")).toHaveValue("2026-01-01");
  await expect(page.locator(".pdf-review")).toContainText(
    "Original shows 8 hari.",
  );
  await expect(page.locator(".rich")).toContainText("Service level: 5 hari");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await expect(
    page
      .locator("section:has(.pdf-review) ~ .article-fields")
      .getByLabel("Title"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Finish" }).click();
  await page.getByRole("button", { name: "Publish now" }).click();
  await expect(page).toHaveURL(
    /\/a\/sop-cof-rd-1-rev-00-pengembangan-produk-baru$/,
  );
  await expect(page.locator("article")).toContainText("Service level: 5 hari");
});
