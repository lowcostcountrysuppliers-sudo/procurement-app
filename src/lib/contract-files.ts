import "server-only";
import { diffWords } from "diff";
import { formatMoment } from "@/lib/dates";

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
export const ALLOWED_CONTRACT_FILES = /\.(docx|pdf|txt)$/i;

// Plain text of an uploaded contract file, for comparing versions. PDFs and old .doc files are stored only.
export async function textFromFile(name: string, data: Buffer): Promise<string | null> {
  if (/\.docx$/i.test(name)) {
    const mammoth = await import("mammoth");
    const r = await mammoth.extractRawText({ buffer: data });
    let t = r.value.replace(/\r/g, "");
    // Our own signature block (added to Word files we generate) is not part of the contract text.
    const sig = t.search(/\nSignatures\s*\n+For and on behalf of /);
    if (sig >= 0) t = t.slice(0, sig);
    const app = t.search(/\nAppendix: Terms and Conditions\s*\n/);
    if (app >= 0) t = t.slice(0, app);
    return t.replace(/\n{3,}/g, "\n\n").trim();
  }
  if (/\.txt$/i.test(name)) return data.toString("utf8").replace(/\r/g, "").trim();
  return null;
}

// Word file from contract text. With head: letterhead + reference row in the page header, a cover (title, parties,
// details) in the first-page header (so a supplier's edited copy is read back without it), and a signature block.
export async function textToDocx(title: string, text: string, head?: PdfHead): Promise<Buffer> {
  const d = await import("docx");
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, Header, Footer, Table, TableRow, TableCell, WidthType, BorderStyle, AlignmentType, PageNumber, ImageRun } = d;
  const paras = text.split(/\n/).filter((line) => !head || line.trim()).map((line) =>
    /^#{1,3} /.test(line)
      ? new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(line.replace(/^#+ /, ""))] })
      : new Paragraph({ children: [new TextRun(line)], spacing: { after: 120 } }),
  );
  if (!head) {
    const doc = new Document({ creator: "Procurement", title, sections: [{ children: [new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(title)] }), ...paras] }] });
    return Buffer.from(await Packer.toBuffer(doc));
  }
  const none = { style: BorderStyle.NONE, size: 0, color: "FFFFFF" };
  const noBorders = { top: none, bottom: none, left: none, right: none, insideHorizontal: none, insideVertical: none };
  const grey = "666670";
  const small = (t: string, opts: { bold?: boolean; color?: string; size?: number } = {}) => new TextRun({ text: t, size: opts.size ?? 14, bold: opts.bold, color: opts.color ?? grey, font: "Arial" });
  const cell = (children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[], w: number) => new TableCell({ children, width: { size: w, type: WidthType.PERCENTAGE } });
  let logoRun: InstanceType<typeof ImageRun> | null = null;
  if (head.company.logo && /png|jpe?g/i.test(head.company.logo.mime)) {
    const type = /png/i.test(head.company.logo.mime) ? "png" : "jpg";
    logoRun = new ImageRun({ type, data: Buffer.from(head.company.logo.data), transformation: { width: 120, height: 36 } });
  }
  const letterhead = () => [
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: noBorders, rows: [new TableRow({ children: [
      cell([new Paragraph({ children: [small(head.company.name, { bold: true, color: "111111", size: 16 })] }), ...head.company.lines.map((l) => new Paragraph({ children: [small(l)] }))], 70),
      cell([new Paragraph({ alignment: AlignmentType.RIGHT, children: logoRun ? [logoRun] : [] })], 30),
    ] })] }),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: { ...noBorders, bottom: { style: BorderStyle.SINGLE, size: 4, color: "CCCCD4" } }, rows: [new TableRow({ children: [
      ...([["Contract no.", head.ref.number], ["Version", String(head.ref.version)], ["Date", head.ref.date]] as const).map(([k, v]) => cell([new Paragraph({ children: [small(k, { size: 12 })] }), new Paragraph({ spacing: { after: 80 }, children: [small(v, { color: "111111", size: 18 })] })], 25)),
      cell([new Paragraph({ children: [small("Page", { size: 12 })] }), new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ children: [PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES], size: 18, font: "Arial" })] })], 25),
    ] })] }),
  ];
  const label = (t: string) => new Paragraph({ children: [new TextRun({ text: t, bold: true, underline: {}, size: 20, font: "Arial" })] });
  const cover = [
    ...letterhead(),
    new Paragraph({ spacing: { before: 400 }, alignment: AlignmentType.CENTER, children: [new TextRun({ text: title, size: 40, font: "Arial", color: "111111" })] }),
    ...(head.typeLabel ? [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: head.typeLabel, size: 24, color: grey, font: "Arial" })] })] : []),
    new Paragraph({ spacing: { before: 240, after: 120 }, indent: { left: 2000 }, children: [new TextRun({ text: "Between", size: 20, font: "Arial", color: "111111" })] }),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: noBorders, rows: [
      ...head.parties.map((pt) => new TableRow({ children: [cell([label(pt.label)], 22), cell(pt.lines.map((l, j) => new Paragraph({ spacing: { after: j === pt.lines.length - 1 ? 200 : 0 }, children: [new TextRun({ text: l, bold: j === 0, size: 20, font: "Arial", color: "111111" })] })), 78)] })),
      ...(head.details.length ? [new TableRow({ children: [cell([label("Contract details")], 22), cell([new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: noBorders, rows: head.details.map(([k, v]) => new TableRow({ children: [cell([new Paragraph({ children: [small(k, { size: 18 })] })], 35), cell([new Paragraph({ children: [new TextRun({ text: v, size: 18, font: "Arial", color: "111111" })] })], 65)] })) })], 78)] })] : []),
    ] }),
    new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "CCCCD4", space: 4 } }, spacing: { after: 200 }, children: [] }),
  ];
  const sides = head.signSides ?? [];
  const signature = sides.length ? [
    new Paragraph({ heading: HeadingLevel.HEADING_2, spacing: { before: 480 }, keepNext: true, children: [new TextRun("Signatures")] }),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, borders: noBorders, rows: [new TableRow({ cantSplit: true, children: sides.map((sd) => cell([
      new Paragraph({ children: [small(`For and on behalf of ${sd.label}`, { size: 16 })] }),
      new Paragraph({ spacing: { after: 360 }, children: [new TextRun({ text: sd.name, bold: true, size: 20, font: "Arial" })] }),
      ...["Signature", "Name", "Title", "Date"].map((k) => new Paragraph({ spacing: { before: 360 }, border: { top: { style: BorderStyle.SINGLE, size: 4, color: "888888", space: 2 } }, children: [small(k, { size: 14 })] })),
    ], Math.floor(100 / sides.length))) })] }),
  ] : [];
  const doc = new Document({
    creator: "Procurement", title,
    styles: { default: { document: { run: { font: "Arial", size: 20 } }, heading2: { run: { font: "Arial", size: 22, bold: true, color: "111111" }, paragraph: { spacing: { before: 240, after: 80 } } } } },
    sections: [{
      properties: { titlePage: true },
      headers: { first: new Header({ children: cover }), default: new Header({ children: letterhead() }) },
      footers: { default: new Footer({ children: [] }) },
      children: [...paras, ...signature, ...(head.appendix ? [
        new Paragraph({ pageBreakBefore: true, heading: HeadingLevel.HEADING_2, children: [new TextRun(head.appendix.title)] }),
        ...head.appendix.body.split(/\n/).map((l) => new Paragraph({ spacing: { after: 80 }, children: [new TextRun({ text: l, size: 18 })] })),
      ] : [])],
    }],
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
// Contract layout: letterhead, reference row, title, parties, key details, sections, signature block.
export type PdfHead = {
  company: { name: string; lines: string[]; logo?: { data: Uint8Array; mime: string } | null };
  ref: { number: string; version: number; date: string };
  typeLabel?: string;
  parties: { label: string; lines: string[] }[];
  details: [string, string][];
  signSides?: { label: string; name: string }[];
  appendix?: { title: string; body: string };
};

export async function textToPdf(title: string, text: string, opts: { subtitle?: string; signatures?: PdfSignature[]; audit?: string[]; basePdf?: Uint8Array; head?: PdfHead } = {}): Promise<Buffer> {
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
  const newPage = () => { page = pdf.addPage([W, H]); y = H - M; if (opts.head && !opts.basePdf) letterhead(); };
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
  const grey = rgb(0.4, 0.4, 0.45), ink = rgb(0.1, 0.1, 0.12), rule = rgb(0.8, 0.8, 0.85);
  const head = opts.head;
  let logo: Awaited<ReturnType<typeof pdf.embedPng>> | null = null;
  if (head?.company.logo) {
    try { logo = /png/i.test(head.company.logo.mime) ? await pdf.embedPng(head.company.logo.data) : /jpe?g/i.test(head.company.logo.mime) ? await pdf.embedJpg(head.company.logo.data) : null; } catch { logo = null; }
  }
  let refY = 0;
  // Letterhead and reference row on every page of the contract.
  const letterhead = () => {
    if (!head) return;
    let yy = H - 36;
    page.drawText(head.company.name, { x: M, y: yy - 8, size: 8, font: bold, color: ink }); yy -= 11;
    for (const l of head.company.lines) { page.drawText(l.slice(0, 95), { x: M, y: yy - 7, size: 7, font, color: grey }); yy -= 9; }
    if (logo) { const sc = Math.min(120 / logo.width, 36 / logo.height); page.drawImage(logo, { x: W - M - logo.width * sc, y: H - 36 - logo.height * sc, width: logo.width * sc, height: logo.height * sc }); }
    yy = Math.min(yy, H - 76) - 6;
    const cols: [string, string][] = [["Contract no.", head.ref.number], ["Version", String(head.ref.version)], ["Date", head.ref.date], ["Page", ""]];
    refY = yy - 17;
    cols.forEach(([k, v], i) => { const x = M + i * (maxW / 4); page.drawText(k, { x, y: yy - 6, size: 6.5, font, color: grey }); if (v) page.drawText(v, { x, y: yy - 17, size: 9, font, color: ink }); });
    yy -= 22;
    page.drawLine({ start: { x: M, y: yy }, end: { x: W - M, y: yy }, thickness: 0.5, color: rule });
    y = yy - 18;
  };
  const need = (h: number) => { if (y - h < M + 20) newPage(); };
  // Text in a column: x offset and width.
  const col = (t: string, x: number, w: number, size = 10.5, f = font, color = ink, gap = 4) => {
    for (const para of t.split("\n")) {
      let line = "";
      const flush = (l: string) => { need(size + gap); page.drawText(l, { x, y: y - size, size, font: f, color }); y -= size + gap; };
      for (const word of para.split(/(\s+)/)) { const n = line + word; if (f.widthOfTextAtSize(n, size) > w && line.trim()) { flush(line.trimEnd()); line = word.trimStart(); } else line = n; }
      flush(line);
    }
  };
  if (!opts.basePdf && head) {
    letterhead();
    const center = (t: string, size: number, f = font, color = ink) => { const tw = f.widthOfTextAtSize(t, size); page.drawText(t, { x: (W - Math.min(tw, maxW)) / 2, y: y - size, size, font: f, color }); y -= size + 6; };
    y -= 18;
    center(title.length > 60 ? title.slice(0, 59) + "…" : title, 20, font);
    if (head.typeLabel) center(head.typeLabel, 12, font, grey);
    y -= 16;
    col("Between", M + 120, maxW - 120, 10.5); y -= 8;
    const L = 120;
    head.parties.forEach((p, i) => {
      need(60);
      const top = y;
      page.drawText(p.label, { x: M, y: y - 10.5, size: 10.5, font: bold, color: ink });
      page.drawLine({ start: { x: M, y: y - 12.5 }, end: { x: M + bold.widthOfTextAtSize(p.label, 10.5), y: y - 12.5 }, thickness: 0.5, color: ink });
      y = top;
      p.lines.forEach((l, j) => col(l, M + L, maxW - L, j === 0 ? 10.5 : 10, j === 0 ? bold : font, j === 0 ? ink : rgb(0.2, 0.2, 0.24), 3));
      y -= i < head.parties.length - 1 ? 12 : 16;
    });
    if (head.details.length) {
      need(40);
      page.drawText("Contract details", { x: M, y: y - 10.5, size: 10.5, font: bold, color: ink });
      page.drawLine({ start: { x: M, y: y - 12.5 }, end: { x: M + bold.widthOfTextAtSize("Contract details", 10.5), y: y - 12.5 }, thickness: 0.5, color: ink });
      for (const [k, v] of head.details) { need(14); page.drawText(k, { x: M + L, y: y - 9.5, size: 9, font, color: grey }); col(v, M + L + 110, maxW - L - 110, 9.5, font, ink, 4.5); }
      y -= 10;
    }
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: rule }); y -= 18;
    // Sections: heading in the left column, text on the right.
    const blocks: { h: string | null; body: string[] }[] = [];
    for (const line of text.split("\n")) {
      if (/^#{1,3} /.test(line)) blocks.push({ h: line.replace(/^#+ /, ""), body: [] });
      else { if (!blocks.length) blocks.push({ h: null, body: [] }); blocks[blocks.length - 1].body.push(line); }
    }
    for (const bl of blocks) {
      const body = bl.body.join("\n").replace(/^\n+|\n+$/g, "");
      need(40);
      if (bl.h) {
        const hy = y; col(bl.h, M, L - 12, 10.5, bold, ink, 3); const after = y; y = hy;
        if (body) col(body, M + L, maxW - L, 10, font, ink, 3.5);
        y = Math.min(y, after) - 14;
      } else if (body) { col(body, M, maxW, 10, font, ink, 3.5); y -= 14; }
    }
    // Signature block (unsigned document): one column per side.
    if (!opts.signatures?.length && head.signSides?.length) {
      need(150);
      y -= 10;
      col("Signatures", M, maxW, 12, bold); y -= 6;
      const w = (maxW - 24) / head.signSides.length, top = y;
      head.signSides.forEach((sd, i) => {
        const x = M + i * (w + 24); let yy = top;
        page.drawText(`For and on behalf of ${sd.label}`, { x, y: yy - 9, size: 8.5, font, color: grey }); yy -= 13;
        page.drawText(sd.name.slice(0, 45), { x, y: yy - 10, size: 10, font: bold, color: ink }); yy -= 34;
        for (const k of ["Signature", "Name", "Title", "Date"]) { page.drawLine({ start: { x, y: yy }, end: { x: x + w, y: yy }, thickness: 0.5, color: grey }); page.drawText(k, { x, y: yy - 9, size: 7.5, font, color: grey }); yy -= 30; }
      });
      y = top - 160;
    }
    if (head.appendix) {
      newPage();
      col(head.appendix.title, M, maxW, 13, bold); y -= 6;
      col(head.appendix.body, M, maxW, 9, font, ink, 3);
    }
  } else if (!opts.basePdf) {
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
      write(`Signed electronically on ${formatMoment(s.signedAt)} · ${s.email}${s.ip ? ` · IP ${s.ip}` : ""}`, 8.5, font, rgb(0.4, 0.4, 0.45));
      y -= 14;
    }
    if (opts.audit?.length) {
      y -= 6;
      write("Audit trail", 12, bold);
      for (const a of opts.audit) write(a, 8.5, font, rgb(0.3, 0.3, 0.35), 3);
    }
  }
  if (head && !opts.basePdf) {
    const pages = pdf.getPages();
    pages.forEach((pg, i) => { pg.drawText(`${i + 1} of ${pages.length}`, { x: M + 3 * (maxW / 4), y: refY, size: 9, font, color: ink }); });
  }
  return Buffer.from(await pdf.save());
}
