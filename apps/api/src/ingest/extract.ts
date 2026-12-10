import mammoth from "mammoth";
import { buildLines, linesToMarkdown, type Glyph } from "./layout.js";

export interface ExtractedPage {
  pageNumber: number;
  markdown: string;
}

export const SUPPORTED_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "text/plain": "txt",
  "text/markdown": "md",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

export function detectKind(filename: string, mime: string): string | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (["pdf", "txt", "md", "docx"].includes(ext)) return ext;
  return SUPPORTED_TYPES[mime] ?? null;
}

async function extractPdf(data: Uint8Array, onPage?: (done: number, total: number) => void): Promise<ExtractedPage[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = pdfjs.getDocument({
    data,
    isEvalSupported: false,
    useSystemFonts: true,
    disableFontFace: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  const pages: ExtractedPage[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const glyphs: Glyph[] = [];
      for (const item of content.items) {
        if (!("str" in item)) continue;
        const [a, b, , d, e, f] = item.transform as number[];
        const size = Math.hypot(a, b) || Math.abs(d);
        glyphs.push({ str: item.str, x: e, y: f, w: item.width, size });
      }
      pages.push({ pageNumber: n, markdown: linesToMarkdown(buildLines(glyphs)) });
      page.cleanup();
      onPage?.(n, doc.numPages);
    }
  } finally {
    await task.destroy();
  }
  return pages;
}

/** Splits plain text into ~4000 char "pages" on paragraph boundaries so citations stay precise. */
function paginateText(text: string): ExtractedPage[] {
  const paras = text.replace(/\r\n/g, "\n").split(/\n{2,}/);
  const pages: ExtractedPage[] = [];
  let buf = "";
  for (const p of paras) {
    if (buf && buf.length + p.length > 4000) {
      pages.push({ pageNumber: pages.length + 1, markdown: buf.trim() });
      buf = "";
    }
    buf += p + "\n\n";
  }
  if (buf.trim()) pages.push({ pageNumber: pages.length + 1, markdown: buf.trim() });
  return pages;
}

export async function extractDocument(
  kind: string,
  data: Buffer,
  onProgress?: (done: number, total: number) => void,
): Promise<ExtractedPage[]> {
  switch (kind) {
    case "pdf":
      return extractPdf(new Uint8Array(data), onProgress);
    case "txt":
    case "md":
      return paginateText(data.toString("utf8"));
    case "docx": {
      const { value } = await mammoth.extractRawText({ buffer: data });
      return paginateText(value);
    }
    default:
      throw new Error(`Unsupported file type: ${kind}`);
  }
}
