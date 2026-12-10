// Turns positioned text fragments from a PDF page into Markdown, rebuilding
// tables from column alignment. PDFs have no notion of "table": only glyphs
// at x/y positions. This module is pure so it can be unit-tested.

export interface Glyph {
  str: string;
  x: number; // left edge
  y: number; // baseline, larger = higher on the page
  w: number;
  size: number; // font size
}

interface Cell {
  text: string;
  x0: number;
  x1: number;
}

export interface Line {
  y: number;
  size: number;
  cells: Cell[];
  /** Raw text runs before gap-merging; used to find table columns. */
  items: Cell[];
}

export function buildLines(glyphs: Glyph[]): Line[] {
  const items = glyphs
    .filter((g) => g.str.trim().length > 0 && g.size > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const groups: { y: number; size: number; items: Glyph[] }[] = [];
  for (const g of items) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(last.y - g.y) <= Math.max(2, 0.45 * Math.min(last.size, g.size))) {
      last.items.push(g);
      last.size = Math.max(last.size, g.size);
    } else {
      groups.push({ y: g.y, size: g.size, items: [g] });
    }
  }

  return groups.map((grp) => {
    const sorted = grp.items.sort((a, b) => a.x - b.x);
    const cells: Cell[] = [];
    for (const g of sorted) {
      const cur = cells[cells.length - 1];
      const gap = cur ? g.x - cur.x1 : Infinity;
      // Word gaps are a fraction of an em; column gaps are wider than one.
      if (cur && gap < grp.size * 1.2) {
        const needsSpace = gap > grp.size * 0.12 && !cur.text.endsWith(" ") && !g.str.startsWith(" ");
        cur.text += (needsSpace ? " " : "") + g.str;
        cur.x1 = Math.max(cur.x1, g.x + g.w);
      } else {
        cells.push({ text: g.str, x0: g.x, x1: g.x + g.w });
      }
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, " ").trim();
    const items = sorted.map((g) => ({ text: g.str.trim(), x0: g.x, x1: g.x + g.w })).filter((c) => c.text);
    return { y: grp.y, size: grp.size, cells: cells.filter((c) => c.text), items };
  });
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function isTableRun(run: Line[]): boolean {
  if (run.length < 2) return false;
  const maxCols = Math.max(...run.map((l) => l.cells.length));
  if (maxCols >= 3) return true;
  // Two columns: a key/value table has short cells, a two-column text layout has long ones.
  const cells = run.flatMap((l) => l.cells);
  const avgLen = cells.reduce((s, c) => s + c.text.length, 0) / cells.length;
  return avgLen < 40;
}

function escapeCell(text: string) {
  return text.replace(/\|/g, "\\|");
}

/**
 * Column boundaries are vertical whitespace channels: project every text run
 * of every row onto the x axis and find the gaps that no row crosses. This
 * works even when column padding is narrower than our word-gap threshold.
 */
function columnIntervals(run: Line[], size: number): [number, number][] {
  const ivs = run.flatMap((l) => l.items.map((i) => [i.x0, i.x1] as [number, number])).sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const iv of ivs) {
    const last = merged[merged.length - 1];
    if (last && iv[0] <= last[1] + size * 0.6) last[1] = Math.max(last[1], iv[1]);
    else merged.push([iv[0], iv[1]]);
  }
  return merged;
}

export function renderTable(run: Line[]): string {
  const size = median(run.map((l) => l.size)) || 10;
  const maxCells = Math.max(...run.map((l) => l.cells.length));
  let cols = columnIntervals(run, size);
  let pieces: (l: Line) => Cell[] = (l) => l.items;
  if (cols.length < maxCells) {
    // A cell spanning several columns hid the channels; fall back to left-edge anchors.
    const tol = size * 1.5;
    const xs = run.flatMap((l) => l.cells.map((c) => c.x0)).sort((a, b) => a - b);
    const anchors: number[] = [];
    for (const x of xs) if (anchors.length === 0 || x - anchors[anchors.length - 1] > tol) anchors.push(x);
    cols = anchors.map((a, i) => [a - tol / 2, (anchors[i + 1] ?? Infinity) - tol / 2]);
    pieces = (l) => l.cells;
  }
  const colOf = (c: Cell) => {
    const i = cols.findIndex(([a, b]) => c.x0 >= a - 1 && c.x0 <= b);
    return i === -1 ? cols.length - 1 : i;
  };

  const rows: string[][] = [];
  for (const line of run) {
    const row: string[] = new Array(cols.length).fill("");
    for (const c of pieces(line)) {
      const i = colOf(c);
      row[i] = row[i] ? `${row[i]} ${c.text}` : c.text;
    }
    const prev = rows[rows.length - 1];
    // A line with an empty first column is usually wrapped text from the row above.
    if (prev && row[0] === "" && rows.length > 1) {
      row.forEach((v, i) => {
        if (v) prev[i] = prev[i] ? `${prev[i]} ${v}` : v;
      });
    } else {
      rows.push(row);
    }
  }

  const [header, ...body] = rows;
  const fmt = (r: string[]) => `| ${r.map(escapeCell).join(" | ")} |`;
  return [fmt(header), `| ${header.map(() => "---").join(" | ")} |`, ...body.map(fmt)].join("\n");
}

function renderProse(lines: Line[], bodySize: number): string[] {
  const blocks: string[] = [];
  let para: string[] = [];
  let prev: Line | null = null;
  const flush = () => {
    if (para.length) blocks.push(para.join(" ").replace(/(\w)- (\p{Ll})/gu, "$1$2"));
    para = [];
  };
  for (const line of lines) {
    const text = line.cells.map((c) => c.text).join("   ");
    const isHeading = line.size >= bodySize * 1.25 && text.length < 120;
    const bigGap = prev ? prev.y - line.y > Math.max(prev.size, line.size) * 1.7 : false;
    if (isHeading) {
      flush();
      blocks.push(`${line.size >= bodySize * 1.6 ? "#" : "##"} ${text}`);
    } else {
      if (bigGap || (prev && Math.abs(prev.size - line.size) > 1.5)) flush();
      para.push(text);
    }
    prev = line;
  }
  flush();
  return blocks;
}

/** Detects a two-column text layout and returns the split x position, or null. */
function columnSplit(lines: Line[]): number | null {
  const twoLong = lines.filter((l) => l.cells.length === 2 && l.cells.every((c) => c.text.length > 25));
  if (lines.length < 6 || twoLong.length / lines.length < 0.4) return null;
  return median(twoLong.map((l) => l.cells[1].x0));
}

export function linesToMarkdown(lines: Line[]): string {
  if (lines.length === 0) return "";
  const bodySize = median(lines.map((l) => l.size));

  const split = columnSplit(lines);
  if (split !== null) {
    const left: Line[] = [];
    const right: Line[] = [];
    for (const l of lines) {
      const lc = l.cells.filter((c) => c.x0 < split - 1);
      const rc = l.cells.filter((c) => c.x0 >= split - 1);
      if (lc.length) left.push({ ...l, cells: lc });
      if (rc.length) right.push({ ...l, cells: rc });
    }
    return [...renderProse(left, bodySize), ...renderProse(right, bodySize)].join("\n\n");
  }

  const blocks: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].cells.length >= 2) {
      let j = i;
      while (
        j + 1 < lines.length &&
        (lines[j + 1].cells.length >= 2 ||
          // allow a wrapped single-cell continuation line inside a table
          (lines[j + 1].cells.length === 1 && j + 2 < lines.length && lines[j + 2].cells.length >= 2)) &&
        lines[j].y - lines[j + 1].y < Math.max(lines[j].size, 8) * 3
      ) {
        j++;
      }
      const run = lines.slice(i, j + 1);
      if (isTableRun(run)) {
        blocks.push(renderTable(run));
        i = j + 1;
        continue;
      }
    }
    // Collect prose until the next potential table start.
    let j = i;
    while (j + 1 < lines.length && !(lines[j + 1].cells.length >= 2 && j + 2 < lines.length && lines[j + 2].cells.length >= 2)) j++;
    blocks.push(...renderProse(lines.slice(i, j + 1), bodySize));
    i = j + 1;
  }
  return blocks.join("\n\n");
}
