import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { articleIssues } from "../src/core/article-checks.js";

const noHeadings = "This article has {n} characters and no headings";
const long = 'Section "{n}" is long';
const vague = 'The heading "{n}" is broad';
const reference = 'Section "{n}" refers elsewhere';
const empty = 'Section "{n}" is empty';
const repeated =
  'The heading "{n}" is repeated in the same part of the article';
const issues = (md: string, published?: string) =>
  articleIssues(md, published).map(({ key, value }) => [
    key.split(".")[0],
    value,
  ]);

describe("article writing suggestions", () => {
  it.each(["", "\n \n", "A short article."])(
    "leaves short articles alone (%j)",
    (md) => {
      expect(issues(md)).toEqual([]);
    },
  );

  it("suggests adding headings only above 600 characters and skips the long-section reminder", () => {
    expect(issues("a".repeat(600))).toEqual([]);
    expect(issues("a".repeat(601))).toEqual([[noHeadings, "601"]]);
    expect(issues("a".repeat(2001))).toEqual([[noHeadings, "2001"]]);
  });

  it("names long sections and checks the introduction, only above 2,000 characters", () => {
    const body = "a".repeat(2000);
    expect(issues(`${body}\n\nSteps\n-----\n${body}`)).toEqual([]);
    expect(issues(`${body}x\n\nSteps\n-----\n${body}x`)).toEqual([
      ["{n} is long", "The introduction"],
      [long, "Steps"],
    ]);
  });

  it.each([
    "Other",
    "Others",
    "Misc",
    "Miscellaneous",
    "GENERAL",
    "Info",
    "Information",
    "Notes",
    "Note",
    "Lain-lain",
    "Lainnya",
    "Lain lain",
    "Umum",
    "Informasi",
    "Catatan",
    "1. Notes!",
    "(2) Informasi…",
    "2.3: General?",
    "3 - Lain-lain.",
  ])("flags the whole vague heading %j", (heading) => {
    expect(issues(`##   ${heading}   \n\nA detail.`)).toEqual([
      [vague, heading],
    ]);
  });

  it("does not flag headings with additional words", () => {
    expect(
      issues(
        "## General Manager approval\n1. Approve\n## Informasi rekening\nID 123",
      ),
    ).toEqual([]);
  });

  it.each([
    "as above",
    "see above",
    "as mentioned above",
    "as described above",
    "see below",
    "seperti di atas",
    "lihat di atas",
    "tersebut di atas",
    "disebutkan di atas",
    "dijelaskan di atas",
    "lihat di bawah",
  ])("flags the reference %j once per section", (phrase) => {
    expect(
      issues(`## Steps\n\n- (${phrase.toUpperCase()}).\n- **${phrase}**.`),
    ).toEqual([[reference, "Steps"]]);
  });

  it("checks references in the introduction and ignores partial matches and code blocks", () => {
    expect(issues("See **below**.\n\n## Steps\nWorks here.")).toEqual([
      ["{n} refers elsewhere", "The introduction"],
    ]);
    expect(
      issues(
        "## Steps\nNotas above or see belowground.\n\n```text\nSee above.\n```\n\n    lihat di atas.\n\n> ~~~\n> lihat di bawah.\n> ~~~",
      ),
    ).toEqual([]);
  });

  it("only counts an empty heading when it has neither Markdown content nor an immediate child", () => {
    expect(
      issues(
        "# Parent\n### Photo\n![](/badge.png)\n### Empty\n***\n### Text\nA detail.\n# Last",
      ),
    ).toEqual([
      [empty, "Empty"],
      [empty, "Last"],
    ]);
  });

  it("reports repeated paths only once, in document order, ignoring case", () => {
    expect(
      issues(
        "# East\n## Verify\nCheck.\n## Notes\nSee above.\n## VERIFY\nCheck.\n## verify\nCheck.\n# West\n## Verify\nCheck.",
      ),
    ).toEqual([
      [repeated, "East > Verify"],
      [vague, "Notes"],
      [reference, "Notes"],
    ]);
    expect(
      issues("# East\n## Verify\nCheck.\n# West\n## Verify\nCheck."),
    ).toEqual([]);
    expect(
      issues("# East > Verify\nCheck.\n# East\n## Verify\nCheck."),
    ).toEqual([]);
  });

  it("supplies a heading position for the matching editor heading", () => {
    const md =
      "Introduction.\n\n# Parent\n## Photo\n![Badge](/badge.png)\n## $&";
    expect(articleIssues(md)[0]?.heading).toEqual({ index: 2, text: "$&" });
  });

  it("only shows new issues in review, matching existing issues by rule and case-insensitive path", () => {
    const published = "# East\n## Notes\nA detail.\n## Steps\nSee below.";
    const draft =
      "# EAST\n## NOTES\nA different detail.\n## Steps\nSee above.\n# West\n## Notes\nA detail.";
    expect(issues(draft, published)).toEqual([[vague, "Notes"]]);
    expect(issues("A".repeat(650), "A".repeat(701))).toEqual([]);
    expect(
      issues("# Steps\nSee above.\n# Steps\nSee below.", "# Steps\nSee above."),
    ).toEqual([
      [repeated, "Steps"],
      [reference, "Steps"],
    ]);
  });

  it("only finds the repeated Verification heading across all sample articles", () => {
    const samples = new URL("../samples/", import.meta.url);
    expect(
      Object.fromEntries(
        readdirSync(samples)
          .filter((name) => name.endsWith(".md"))
          .map((name) => [
            name,
            issues(readFileSync(new URL(name, samples), "utf8")),
          ]),
      ),
    ).toEqual({
      "backup.md": [[repeated, "Verification"]],
      "bank.md": [],
      "cuti.md": [],
      "gaji.md": [],
      "incident.md": [],
      "klaim.md": [],
      "laptop.md": [],
      "onboarding.md": [],
      "retur.md": [],
      "tamu.md": [],
    });
  });
});
