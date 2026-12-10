import type { ExtractedPage } from "./extract.js";

export interface Chunk {
  pageNumber: number;
  kind: "text" | "table";
  section: string | null;
  content: string;
}

const TARGET = 1200; // chars, about 300 tokens
const MAX = 1800; // the embedding model reads ~512 tokens

function splitTable(table: string): string[] {
  if (table.length <= MAX) return [table];
  const [header, sep, ...rows] = table.split("\n");
  const parts: string[] = [];
  let cur: string[] = [];
  let len = header.length + sep.length;
  for (const row of rows) {
    if (cur.length && len + row.length > MAX) {
      parts.push([header, sep, ...cur].join("\n"));
      cur = [];
      len = header.length + sep.length;
    }
    cur.push(row);
    len += row.length + 1;
  }
  if (cur.length) parts.push([header, sep, ...cur].join("\n"));
  return parts;
}

function splitLongText(text: string): string[] {
  if (text.length <= MAX) return [text];
  const sentences = text.split(/(?<=[.!?])\s+/);
  const out: string[] = [];
  let buf = "";
  for (const s of sentences) {
    if (buf && buf.length + s.length > TARGET) {
      out.push(buf.trim());
      buf = "";
    }
    // A single enormous "sentence" (e.g. a run-on list) is hard-cut.
    if (s.length > MAX) {
      for (let i = 0; i < s.length; i += TARGET) out.push(s.slice(i, i + TARGET));
      continue;
    }
    buf += s + " ";
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

/**
 * Structure-aware chunking: never splits inside a table row, keeps a table's
 * header on every piece, keeps the short caption above a table with it, and
 * never crosses a page boundary so every chunk has exactly one page to cite.
 */
export function chunkPages(pages: ExtractedPage[]): Chunk[] {
  const chunks: Chunk[] = [];
  let section: string | null = null;

  for (const page of pages) {
    const blocks = page.markdown.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
    let buf: string[] = [];
    let bufSection = section;
    const flush = () => {
      const text = buf.join("\n\n").trim();
      // A heading on its own carries no answerable content; its text lives on as chunk.section.
      if (text && buf.some((b) => !b.startsWith("#"))) {
        for (const piece of splitLongText(text)) {
          chunks.push({ pageNumber: page.pageNumber, kind: "text", section: bufSection, content: piece });
        }
      }
      buf = [];
      bufSection = section;
    };

    for (const block of blocks) {
      if (block.startsWith("#")) {
        flush();
        section = block.replace(/^#+\s*/, "").slice(0, 200);
        bufSection = section;
        buf.push(block);
        continue;
      }
      if (block.startsWith("|")) {
        // Pull a short lead-in ("Table 2: Fees") into the table chunk.
        let caption = "";
        const last = buf[buf.length - 1];
        if (last && last.length < 200 && !last.startsWith("#")) {
          caption = buf.pop()!;
        }
        flush();
        for (const part of splitTable(block)) {
          chunks.push({
            pageNumber: page.pageNumber,
            kind: "table",
            section,
            content: caption ? `${caption}\n\n${part}` : part,
          });
        }
        continue;
      }
      if (buf.join("\n\n").length + block.length > TARGET && buf.some((b) => !b.startsWith("#"))) flush();
      buf.push(block);
    }
    flush();
  }
  return chunks.filter((c) => c.content.replace(/[#|\-\s]/g, "").length > 0);
}

/** What actually gets embedded: the chunk plus its document and section context. */
export function embeddingText(docName: string, chunk: Chunk): string {
  return `${docName}${chunk.section ? ` | ${chunk.section}` : ""}\n${chunk.content}`;
}
