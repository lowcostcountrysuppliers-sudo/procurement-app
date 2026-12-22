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

// ---- Word protection for supplier review ----
// "locked": read-only, comments allowed. "tracked": edits allowed but always tracked.
const AFTER_PROTECTION = ["autoFormatOverride", "styleLockTheme", "styleLockQFSet", "defaultTabStop", "autoHyphenation", "consecutiveHyphenLimit", "hyphenationZone", "doNotHyphenateCaps", "showEnvelope", "summaryLength", "clickAndTypeStyle", "defaultTableStyle", "evenAndOddHeaders", "bookFoldRevPrinting", "bookFoldPrinting", "bookFoldPrintingSheets", "drawingGridHorizontalSpacing", "drawingGridVerticalSpacing", "displayHorizontalDrawingGridEvery", "displayVerticalDrawingGridEvery", "doNotUseMarginsForDrawingGridOrigin", "drawingGridHorizontalOrigin", "drawingGridVerticalOrigin", "doNotShadeFormData", "noPunctuationKerning", "characterSpacingControl", "printTwoOnOne", "strictFirstAndLastChars", "noLineBreaksAfter", "noLineBreaksBefore", "savePreviewPicture", "doNotValidateAgainstSchema", "saveInvalidXml", "ignoreMixedContent", "alwaysShowPlaceholderText", "doNotDemarcateInvalidXml", "saveXmlDataOnly", "useXSLTWhenSaving", "saveThroughXslt", "showXMLTags", "alwaysMergeEmptyNamespace", "updateFields", "hdrShapeDefaults", "footnotePr", "endnotePr", "compat", "docVars", "rsids", "m:mathPr", "attachedSchema", "themeFontLang", "clrSchemeMapping", "doNotIncludeSubdocsInStats", "doNotAutoCompressPictures", "forceUpgrade", "captions", "readModeInkLockDown", "smartTagType", "sl:schemaLibrary", "shapeDefaults", "doNotEmbedSmartTags", "decimalSymbol", "listSeparator"];
export async function protectDocx(data: Uint8Array, mode: "locked" | "tracked"): Promise<Buffer> {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(data);
  const f = zip.file("word/settings.xml");
  let xml = f ? await f.async("string") : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"></w:settings>`;
  xml = xml.replace(/<w:documentProtection\b[^>]*\/>/g, "").replace(/<w:trackRevisions\b[^>]*\/>/g, "");
  const add = (mode === "tracked" ? `<w:trackRevisions/>` : "") + `<w:documentProtection w:edit="${mode === "tracked" ? "trackedChanges" : "comments"}" w:enforcement="1"/>`;
  const idx = AFTER_PROTECTION.map((t) => xml.search(new RegExp(`<${t.includes(":") ? t : `w:${t}`}[\\s/>]`))).filter((i) => i >= 0);
  const at = idx.length ? Math.min(...idx) : xml.lastIndexOf("</w:settings>");
  xml = xml.slice(0, at) + add + xml.slice(at);
  zip.file("word/settings.xml", xml);
  if (!f) {
    // register settings part
    const rels = zip.file("word/_rels/document.xml.rels");
    if (rels) {
      let r = await rels.async("string");
      if (!r.includes("settings.xml")) r = r.replace("</Relationships>", `<Relationship Id="rIdSettingsP" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>`);
      zip.file("word/_rels/document.xml.rels", r);
    }
    const ct = zip.file("[Content_Types].xml");
    if (ct) {
      let c = await ct.async("string");
      if (!c.includes("/word/settings.xml")) c = c.replace("</Types>", `<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/></Types>`);
      zip.file("[Content_Types].xml", c);
    }
  }
  return zip.generateAsync({ type: "nodebuffer" });
}

// Whether a Word file contains tracked changes, and whether protection is still on.
export async function docxReviewInfo(data: Uint8Array) {
  try {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(data);
    const doc = (await zip.file("word/document.xml")?.async("string")) ?? "";
    const settings = (await zip.file("word/settings.xml")?.async("string")) ?? "";
    return { tracked: /<w:(ins|del)\b/.test(doc), protectedNow: /<w:documentProtection\b[^>]*w:enforcement="(1|true|on)"/.test(settings) };
  } catch { return null; }
}

// ---- PDF from contract text (supports Turkish and German characters) ----
export type PdfSignature = { name: string; title?: string | null; side: string; signedAt: Date; kind: string; text?: string | null; image?: string | null; email: string; ip?: string | null };
export async function textToPdf(title: string, text: string, opts: { subtitle?: string; signatures?: PdfSignature[]; audit?: string[]; basePdf?: Uint8Array } = {}): Promise<Buffer> {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const fontkit = (await import("@pdf-lib/fontkit")).default;
  const { readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const dir = path.join(process.cwd(), "assets", "fonts");
  const pdf = opts.basePdf ? await PDFDocument.load(opts.basePdf, { ignoreEncryption: true }) : await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await readFile(path.join(dir, "DejaVuSans.ttf")), { subset: true });
  const bold = await pdf.embedFont(await readFile(path.join(dir, "DejaVuSans-Bold.ttf")), { subset: true });
  pdf.setTitle(title);
  const W = 595, H = 842, M = 56, maxW = W - 2 * M;
  let page = opts.basePdf ? pdf.getPage(0) : pdf.addPage([W, H]), y = H - M;
  const newPage = () => { page = pdf.addPage([W, H]); y = H - M; };
  const wrap = (s: string, f: typeof font, size: number) => {
    const out: string[] = [];
    for (const para of s.split("\n")) {
      let line = "";
      for (const word of para.split(/(\s+)/)) {
        const t = line + word;
        if (f.widthOfTextAtSize(t, size) > maxW && line.trim()) { out.push(line.trimEnd()); line = word.trimStart(); } else line = t;
      }
      out.push(line);
    }
    return out;
  };
  const write = (s: string, size = 10.5, f = font, color = rgb(0.1, 0.1, 0.12), gap = 4) => {
    for (const l of wrap(s, f, size)) {
      if (y < M + size) newPage();
      page.drawText(l, { x: M, y: y - size, size, font: f, color });
      y -= size + gap;
    }
  };
  if (!opts.basePdf) {
    write(title, 17, bold, rgb(0.05, 0.05, 0.1), 6);
    if (opts.subtitle) write(opts.subtitle, 9, font, rgb(0.4, 0.4, 0.45));
    y -= 10;
    for (const line of text.split("\n")) {
      if (/^#{1,3} /.test(line)) { y -= 6; write(line.replace(/^#+ /, ""), 12, bold); }
      else if (!line.trim()) y -= 7;
      else write(line);
    }
  }
  if (opts.signatures?.length) {
    newPage();
    write("Signatures", 15, bold, rgb(0.05, 0.05, 0.1), 10);
    if (opts.subtitle) write(`${title} · ${opts.subtitle}`, 9, font, rgb(0.4, 0.4, 0.45), 8);
    for (const s of opts.signatures) {
      if (y < M + 120) newPage();
      write(`${s.side === "supplier" ? "Supplier" : "Company"}: ${s.name}${s.title ? `, ${s.title}` : ""}`, 11, bold);
      if (s.kind === "drawn" && s.image?.startsWith("data:image/png;base64,")) {
        const img = await pdf.embedPng(Buffer.from(s.image.split(",")[1], "base64"));
        const scale = Math.min(200 / img.width, 60 / img.height);
        page.drawImage(img, { x: M, y: y - img.height * scale - 4, width: img.width * scale, height: img.height * scale });
        y -= img.height * scale + 10;
      } else {
        write(s.text ?? s.name, 20, font, rgb(0.1, 0.15, 0.45), 6);
      }
      page.drawLine({ start: { x: M, y }, end: { x: M + 220, y }, thickness: 0.6, color: rgb(0.5, 0.5, 0.55) });
      y -= 6;
      write(`Signed electronically on ${s.signedAt.toISOString().slice(0, 16).replace("T", " ")} UTC · ${s.email}${s.ip ? ` · IP ${s.ip}` : ""}`, 8.5, font, rgb(0.4, 0.4, 0.45));
      y -= 14;
    }
    if (opts.audit?.length) {
      y -= 6;
      write("Audit trail", 12, bold);
      for (const a of opts.audit) write(a, 8.5, font, rgb(0.3, 0.3, 0.35), 3);
    }
  }
  return Buffer.from(await pdf.save());
}
