import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildLines, linesToMarkdown, type Glyph } from "./layout.js";
import { chunkPages } from "./chunk.js";
import { extractDocument } from "./extract.js";

const g = (str: string, x: number, y: number, size = 10): Glyph => ({ str, x, y, w: str.length * size * 0.5, size });

describe("layout", () => {
  it("rebuilds a table from aligned columns", () => {
    const glyphs = [
      g("Plan", 50, 700), g("Price", 200, 700), g("Seats", 300, 700),
      g("Basic", 50, 685), g("10", 200, 685), g("1", 300, 685),
      g("Pro", 50, 670), g("25", 200, 670), g("5", 300, 670),
    ];
    const md = linesToMarkdown(buildLines(glyphs));
    expect(md).toContain("| Plan | Price | Seats |");
    expect(md).toContain("| Pro | 25 | 5 |");
  });

  it("keeps ordinary prose as a paragraph", () => {
    const glyphs = [g("The quick brown fox jumps over", 50, 700), g("the lazy dog.", 50, 686)];
    expect(linesToMarkdown(buildLines(glyphs))).toBe("The quick brown fox jumps over the lazy dog.");
  });

  it("does not treat a two-column text layout as a table", () => {
    const left = "This is a long line of body text in the left column";
    const right = "And this is a long line of body text in the right col";
    const glyphs = Array.from({ length: 8 }, (_, i) => [g(left, 40, 700 - i * 14), g(right, 320, 700 - i * 14)]).flat();
    const md = linesToMarkdown(buildLines(glyphs));
    expect(md).not.toContain("|");
    // left column is read fully before the right column
    expect(md.indexOf("left column")).toBeLessThan(md.indexOf("right col"));
  });
});

describe("chunking", () => {
  it("keeps the table header on every piece of a long table", () => {
    const header = "| A | B |\n| --- | --- |";
    const rows = Array.from({ length: 200 }, (_, i) => `| row ${i} | value ${i} |`).join("\n");
    const chunks = chunkPages([{ pageNumber: 3, markdown: `Caption: big table\n\n${header}\n${rows}` }]);
    const tables = chunks.filter((c) => c.kind === "table");
    expect(tables.length).toBeGreaterThan(1);
    for (const t of tables) {
      expect(t.content).toContain("| A | B |");
      expect(t.pageNumber).toBe(3);
    }
    expect(tables[0].content.startsWith("Caption: big table")).toBe(true);
  });

  it("tracks the section heading", () => {
    const chunks = chunkPages([{ pageNumber: 1, markdown: "## Refunds\n\nRefunds take 14 days." }]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].section).toBe("Refunds");
  });
});

describe("pdf extraction (fixture)", () => {
  it("extracts the leave table with correct cells", async () => {
    const pages = await extractDocument("pdf", readFileSync(new URL("../../../../fixtures/Leave_Policy.pdf", import.meta.url)));
    expect(pages).toHaveLength(2);
    expect(pages[0].markdown).toContain("| Annual leave | 18 | Yes | 14 days |");
    expect(pages[1].markdown).toContain("| More than 10 days | Department head | 10 working days |");
  });
});
