import { test, expect } from "@playwright/test";
for (const width of [1280, 390])
  test(`writing suggestions at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.addInitScript(() => {
      localStorage.lang = "id";
      localStorage.theme = "light";
    });
    const live = `## Umum\n\n${"Isi SOP.\n\n".repeat(60)}`,
      body_md = `${live}## Pengajuan\n\nIkuti langkah seperti di atas.\n\n## Lampiran $&\n`;
    const doc = {
      slug: "cuti",
      title: "Cuti",
      project: "office",
      version: 1,
      status: "published",
      tags: [],
    };
    const data: Record<string, unknown> = {
      me: { role: "admin", name: "Sari" },
      projects: [{ slug: "office", name: "Office", visibility: "public" }],
      articles: [doc],
      "articles/cuti": { ...doc, body_md },
      "articles/live": { ...doc, slug: "live", body_md: live },
      proposals: [
        { id: 1, status: "pending" },
        { id: 2, status: "pending" },
      ],
      "proposals/1": {
        id: 1,
        title: "Baru",
        status: "pending",
        content: { ...doc, slug: "baru", body_md },
      },
      "proposals/2": {
        id: 2,
        title: "Ubah",
        status: "pending",
        article_id: 1,
        content: { ...doc, slug: "live", body_md },
      },
    };
    await page.route("**/*", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith("/assets/"))
        return route.fulfill({ path: "dist/ui" + path });
      if (!path.startsWith("/api/"))
        return route.fulfill({ path: "dist/ui/index.html" });
      return route.fulfill({ json: data[path.slice(5)] ?? [] });
    });
    const shot = async (name: string) => {
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      if (process.env.WRITING_SHOTS)
        await page.screenshot({
          path: `${process.env.WRITING_SHOTS}/${name}-${width}.png`,
          fullPage: name === "review",
        });
    };

    await page.goto("http://writing.test/a/cuti?page=edit");
    const heading = page.locator(".ProseMirror h2", { hasText: "Pengajuan" });
    await expect(heading).toBeAttached();
    await expect(heading).not.toBeInViewport();
    await page
      .getByRole("button", { name: /Selesai|Lanjut/ })
      .first()
      .click();
    const dialog = page.locator("dialog.finish");
    await expect(dialog).toContainText('Judul "Umum" masih terlalu umum');
    await expect(dialog).toContainText('Bagian "Lampiran $&" masih kosong');
    await expect(
      dialog.getByRole("button", { name: "Terbitkan sekarang" }),
    ).toBeEnabled();
    await shot("finish");
    await dialog
      .locator(".finish-reminder", { hasText: 'Bagian "Pengajuan"' })
      .getByRole("button")
      .click();
    await expect(dialog).toBeHidden();
    // The editor scrolls to its caret just after gaining focus.
    await page.waitForTimeout(300);
    await expect(heading).toBeInViewport();

    // Edits show only problems the live version does not already have.
    await page.goto("http://writing.test/?page=review");
    const [added, edited] = [0, 1].map((i) =>
      page.locator("section").filter({
        has: page.getByRole("heading", {
          name: ["Baru", "Ubah"][i],
          exact: true,
        }),
      }),
    );
    await expect(added!.locator(".finish-reminder")).toHaveCount(3);
    await expect(edited!.locator(".finish-reminder")).toHaveCount(2);
    await expect(edited!).not.toContainText("masih terlalu umum");
    await shot("review");
  });
