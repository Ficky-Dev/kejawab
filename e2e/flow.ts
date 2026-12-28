import { createServer } from "node:http";
import { expect, type Page } from "@playwright/test";
let providerRequests = 0,
  hold: Promise<void> | undefined;
export const fake = createServer(async (req, res) => {
  providerRequests++;
  let raw = "";
  for await (const part of req) raw += part;
  const { messages, response_format } = JSON.parse(raw);
  if (Array.isArray(messages.at(-1).content)) {
    const content = JSON.stringify(
      messages.at(-1).content[0].type === "file"
        ? {
            issues: [
              { page: "3", draft: "5 hari", problem: "Original shows 8 hari." },
            ],
          }
        : {
            title: "SOP.COF-RD-1 Rev 00 PENGEMBANGAN PRODUK BARU",
            effective_date: "2026-01-01",
            body_md: "## Review\n\nService level: 5 hari",
          },
    );
    res.end(
      `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    );
    return;
  }
  // The last message may be the search reminder, not the question.
  const lastUser = messages.findLast(
    (message: { role: string }) => message.role === "user",
  );
  const missing = JSON.parse(lastUser?.content ?? "{}").question === "Parking?";
  const read = messages.at(-1).role === "tool";
  const args = missing
    ? { status: "not_covered", language: "en" }
    : read
      ? {
          status: "answered",
          language: "en",
          points: [
            {
              text: "Guests must wear a badge.",
              citations: [
                {
                  slug: "visitor-access",
                  anchor: "identification",
                  quote: "All guests must wear a badge.",
                },
              ],
            },
          ],
        }
      : { slug: "visitor-access" };
  const message = response_format
    ? {
        content: JSON.stringify({
          checks: [{ point: 1, supported: true, relevant: true }],
        }),
      }
    : {
        tool_calls: [
          {
            type: "function",
            id: "call",
            function: {
              name: missing || read ? "answer" : "read_article",
              arguments: JSON.stringify(args),
            },
          },
        ],
      };
  if (!read && !missing && !response_format)
    await new Promise((r) => setTimeout(r, 2200));
  if (message.tool_calls) {
    const call = message.tool_calls[0]!;
    const args = call.function.arguments;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (delta: unknown) =>
      res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
    send({
      tool_calls: [
        {
          index: 0,
          ...call,
          function: { ...call.function, arguments: args.slice(0, -1) },
        },
      ],
    });
    if (read) await hold;
    send({
      tool_calls: [{ index: 0, function: { arguments: args.slice(-1) } }],
    });
    res.end(
      'data: {"choices":[{"finish_reason":"tool_calls"}],"usage":{"total_tokens":1234}}\n\ndata: [DONE]\n\n',
    );
    return;
  }
  res.end(
    JSON.stringify({ choices: [{ message }], usage: { total_tokens: 1234 } }),
  );
});
export async function mobileChat(page: Page, base: string) {
  await page.goto(base);
  const examples = page.locator(".examples");
  await expect(examples.getByText("Available articles")).toBeVisible();
  await expect(
    examples.getByRole("link", { name: "Visitor access" }),
  ).toHaveAttribute("href", "/a/visitor-access");
  const input = page.getByLabel("Ask a question");
  const ask = async (text: string) => {
    await input.fill(text);
    await page.getByRole("button", { name: "Ask", exact: true }).tap();
  };
  await ask("Are badges required?");
  await expect(page.locator(".chat section .cite")).toHaveCount(1);
  const conversation = page.url();
  await ask("What should visitors wear?");
  await expect(page.locator(".chat section .cite")).toHaveCount(2);
  await expect(page).toHaveURL(conversation);
  await expect(input).not.toBeFocused();
  await expect
    .poll(() =>
      page
        .locator(".chat section")
        .last()
        .evaluate((turn) => {
          const question = turn
              .querySelector(".question")!
              .getBoundingClientRect(),
            answer = document.createRange(),
            header = document.querySelector("header")!.getBoundingClientRect(),
            composer = document
              .querySelector(".composer")!
              .getBoundingClientRect();
          answer.selectNodeContents(
            turn.querySelector(".question + div")!.firstChild!,
          );
          const line = answer.getClientRects()[0],
            offset = question.top - header.bottom;
          return {
            nearHeader: offset >= 0 && offset <= 16,
            beginsBelowQuestion: line.top >= question.bottom,
            clearsComposer: line.bottom <= composer.top,
          };
        }),
    )
    .toEqual({
      nearHeader: true,
      beginsBelowQuestion: true,
      clearsComposer: true,
    });
}
export async function chatFlow(
  page: Page,
  shots: (name: string) => Promise<void>,
  seedStats: () => void,
) {
  const base = new URL(page.url()).origin,
    click = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
  await page.goto(base);
  const question = page.getByLabel("Ask a question");
  await question.fill("What must guests wear?");
  await question.press("Shift+Enter");
  await expect(question).toHaveValue("What must guests wear?\n");
  let release!: () => void;
  hold = new Promise<void>((r) => (release = r));
  await question.press("Enter");
  await expect(page.getByRole("status")).toBeVisible();
  await shots("progress");
  try {
    await expect(page.locator(".chat [aria-live=polite] .point")).toHaveText(
      "Guests must wear a badge.",
    );
    await expect(page.locator(".chat .cite")).toHaveCount(0);
  } finally {
    release();
    hold = undefined;
  }
  const chip = page.getByRole("button", {
      name: "Source 1: Visitor access / Identification",
    }),
    quote = page.locator(".quotes blockquote");
  await expect(quote).toBeHidden();
  await chip.click();
  await expect(quote).toBeVisible();
  await expect(quote).toHaveText("All guests must wear a badge.");
  await page.keyboard.press("Escape");
  await expect(quote).toBeHidden();
  await expect(chip).toBeFocused();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await click("Copy answer");
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe("Guests must wear a badge.\nVisitor access");
  await click("Helpful");
  await expect(page.getByLabel("Helpful", { exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await shots("answered");
  await chip.click();
  await page.locator(".quotes").getByRole("link").click();
  await expect(page.locator(":target")).toHaveText("Identification");
  await expect(page.locator("article mark")).toHaveText(
    "All guests must wear a badge.",
  );
  await page.route("**/api/articles/visitor-access", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.body_md = json.body_md.replace("must wear", "**must** wear");
    await route.fulfill({ response, json });
  });
  for (const quote of ["All guests **must** wear a badge.", "Missing quote"]) {
    await page.evaluate(
      (quote) =>
        sessionStorage.setItem(
          "citation",
          JSON.stringify({ href: location.href, quote }),
        ),
      quote,
    );
    await page.reload();
    if (quote.startsWith("All")) {
      await expect(page.locator("article strong mark")).toHaveText("must");
      expect(
        (await page.locator("article mark").allTextContents()).join(""),
      ).toBe("All guests must wear a badge.");
    } else
      await expect(page.locator(":target mark")).toHaveText("Identification");
  }
  await page.unroute("**/api/articles/visitor-access");
  await page.goto(base);
  await page.getByRole("link", { name: "What must guests wear?" }).click();
  await chip.click();
  await expect(quote).toBeVisible();
  await page.goto(base);
  await question.fill("Parking?");
  await click("Ask");
  await expect(page.getByText(/couldn’t find/)).toBeVisible();
  await shots("not-covered");
  await page.goto(base + "/?page=questions");
  await expect(page.locator("main h1")).toHaveText("Answer gaps");
  await expect(page.locator("main").getByText("Parking?")).toBeVisible();
  await shots("questions");
  await page.getByRole("link", { name: "Statistics" }).click();
  await expect(page.locator(".tiles strong")).toHaveText([
    "4",
    "75%",
    "100%",
    /.+/,
  ]);
  await expect(page.locator(".rankings")).toContainText("Parking?");
  await expect(page.locator(".usage b").first()).toHaveText("13,574 tokens");
  await click("7 days");
  await expect(page).toHaveURL(/days=7/);
  await page.getByText("Show as table").first().click();
  await expect(page.locator("details[open] tbody tr")).toHaveCount(7);
  await expect(page.locator("details[open] tbody tr:last-child td")).toHaveText(
    [/.+/, "3", "1"],
  );
  seedStats();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "By model", exact: true }),
  ).toBeVisible();
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.locator(".models table")).toContainText(
      "gemini-2.5-flash-lite",
    );
    for (const name of ["Chat tokens per day", "PDF import tokens per day"]) {
      const plot = page.getByRole("slider", { name });
      await plot.press("Home");
      await expect(plot).toHaveAttribute("aria-valuenow", "1");
      await expect(plot.locator(".stat-tip")).toBeVisible();
      await plot.press("Escape");
      const section = plot.locator("..");
      await section.locator("summary").click();
      await expect(section.locator("tbody tr")).toHaveCount(7);
      if (name.startsWith("PDF"))
        await expect(section.locator("table")).toContainText("185,000");
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
      await section.locator("summary").click();
    }
    if (process.env.STATS_SHOTS) {
      await page.mouse.move(0, 0);
      await page.locator("main h1").click();
      for (const name of width === 390 ? ["phone"] : ["desktop", "dark"]) {
        await page.evaluate(
          (theme) => (document.documentElement.dataset.theme = theme),
          name === "dark" ? "dark" : "light",
        );
        await page.screenshot({
          path: `${process.env.STATS_SHOTS}/${name}.png`,
          fullPage: true,
        });
      }
      await page.evaluate(
        () => (document.documentElement.dataset.theme = "light"),
      );
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  const before = providerRequests;
  await page.goto(base);
  await question.fill("What must guests wear?");
  await click("Ask");
  await page.locator(".sources summary").click();
  await page.locator(".sources a").click();
  await expect(page.locator(":target")).toHaveText("Identification");
  expect(providerRequests).toBe(before);
  await page.goto(base + "/?page=edit");
  const editor = page.locator(".ProseMirror").first();
  await editor.click();
  await page.keyboard.type("/");
  const slash = page.locator(".milkdown-slash-menu");
  await expect(slash).toBeVisible();
  await shots("slash");
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(async () => {
        const b = await slash.boundingBox();
        return (
          b &&
          b.x >= 0 &&
          b.y >= 0 &&
          b.x + b.width <= width &&
          b.y + b.height <= 900
        );
      })
      .toBe(true);
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press("Backspace");
  await page.goto(base);
}
