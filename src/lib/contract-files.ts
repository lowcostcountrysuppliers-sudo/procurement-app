import "server-only";
import { diffWords } from "diff";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const ALLOWED_CONTRACT_FILES = /\.(docx|pdf|txt)$/i;

// Plain text of an uploaded contract file, for comparing versions. PDFs and old .doc files are stored only.
export async function textFromFile(name: string, data: Buffer): Promise<string | null> {
  if (/\.docx$/i.test(name)) {
    const mammoth = await import("mammoth");
    const r = await mammoth.extractRawText({ buffer: data });
    return r.value.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  }
  if (/\.txt$/i.test(name)) return data.toString("utf8").replace(/\r/g, "").trim();
  return null;
}

// A simple Word file from contract text: first line as title, blank lines separate paragraphs.
export async function textToDocx(title: string, text: string): Promise<Buffer> {
  const { Document, Packer, Paragraph, TextRun, HeadingLevel } = await import("docx");
  const paras = text.split(/\n/).map((line) =>
    /^#{1,3} /.test(line)
      ? new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(line.replace(/^#+ /, ""))] })
      : new Paragraph({ children: [new TextRun(line)], spacing: { after: 120 } }),
  );
  const doc = new Document({
    creator: "Procurement", title,
    sections: [{ children: [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(title)] }), ...paras] }],
  });
  return Buffer.from(await Packer.toBuffer(doc));
}

export type DiffPart = { kind: "same" | "added" | "removed"; text: string };

// Word-level differences between two versions' text.
export function compareText(a: string, b: string): { parts: DiffPart[]; added: number; removed: number } {
  const parts: DiffPart[] = diffWords(a, b).map((p) => ({ kind: p.added ? "added" : p.removed ? "removed" : "same", text: p.value }));
  const words = (k: DiffPart["kind"]) => parts.filter((p) => p.kind === k).reduce((n, p) => n + (p.text.match(/\S+/g)?.length ?? 0), 0);
  return { parts, added: words("added"), removed: words("removed") };
}
