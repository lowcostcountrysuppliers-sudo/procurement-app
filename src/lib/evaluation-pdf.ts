import "server-only";
import { scoreTone, TONE_LABEL, type Tone } from "@/lib/evaluation-shared";

type Input = {
  company: string; supplier: string; period: string; submitted: string; total: number; green: number; amber: number;
  rows: { name: string; weight: number; score: number; by: string; comment: string }[]; actions: string[];
};

export async function evaluationPdf(e: Input): Promise<Buffer> {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const fontkit = (await import("@pdf-lib/fontkit")).default;
  const { readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const dir = path.join(process.cwd(), "assets", "fonts");
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await readFile(path.join(dir, "DejaVuSans.ttf")), { subset: true });
  const bold = await pdf.embedFont(await readFile(path.join(dir, "DejaVuSans-Bold.ttf")), { subset: true });
  const W = 595, H = 842, M = 50;
  const ink = rgb(0.06, 0.09, 0.16), grey = rgb(0.39, 0.45, 0.55), rule = rgb(0.89, 0.91, 0.94);
  const COLOR: Record<Tone, ReturnType<typeof rgb>> = { green: rgb(0.09, 0.64, 0.29), amber: rgb(0.96, 0.62, 0.04), red: rgb(0.86, 0.15, 0.15), none: grey };
  pdf.setTitle(`Supplier evaluation ${e.period}: ${e.supplier}`);
  let page = pdf.addPage([W, H]), y = H - M;
  const need = (h: number) => { if (y - h < M) { page = pdf.addPage([W, H]); y = H - M; } };
  const wrap = (t: string, w: number, size: number, f = font) => {
    const out: string[] = [];
    for (const para of t.split(/\r?\n/)) {
      let line = "";
      for (let word of para.split(/\s+/)) {
        if (f.widthOfTextAtSize(line ? `${line} ${word}` : word, size) <= w) { line = line ? `${line} ${word}` : word; continue; }
        if (line) out.push(line);
        // A single word wider than the column is cut.
        while (f.widthOfTextAtSize(word, size) > w) { let n = word.length - 1; while (f.widthOfTextAtSize(word.slice(0, n), size) > w) n--; out.push(word.slice(0, n)); word = word.slice(n); }
        line = word;
      }
      out.push(line);
    }
    return out;
  };
  const lines = (t: string, x: number, w: number, size: number, f = font, color = ink) => {
    for (const l of wrap(t, w, size, f)) { need(size + 5); page.drawText(l, { x, y: y - size, size, font: f, color }); y -= size + 5; }
  };
  const box = (score: number, x: number, top: number, w: number, h: number, size: number) => {
    page.drawRectangle({ x, y: top - h, width: w, height: h, color: COLOR[scoreTone(score, e.green, e.amber)] });
    const t = String(score);
    page.drawText(t, { x: x + (w - bold.widthOfTextAtSize(t, size)) / 2, y: top - h / 2 - size * 0.36, size, font: bold, color: rgb(1, 1, 1) });
  };
  box(e.total, W - M - 70, y, 70, 50, 24);
  const caption = `out of 10 · ${TONE_LABEL[scoreTone(e.total, e.green, e.amber)]}`;
  page.drawText(caption, { x: W - M - font.widthOfTextAtSize(caption, 7.5), y: y - 62, size: 7.5, font, color: grey });
  lines(e.company, M, 380, 9, font, grey);
  lines(`Supplier evaluation ${e.period}`, M, 380, 17, bold);
  lines(e.supplier, M, 330, 12, bold);
  lines(`Submitted ${e.submitted}`, M, 330, 9, font, grey);
  y -= 14;
  for (const r of e.rows) {
    const comment = r.comment ? wrap(r.comment, 420, 9) : [];
    need(Math.min(comment.length, 4) * 14 + 46);
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.7, color: rule });
    y -= 10;
    box(r.score, W - M - 44, y, 44, 24, 12);
    lines(r.name, M, 420, 11, bold);
    lines(`Weight ${r.weight}%${r.by ? ` · scored by ${r.by}` : ""}`, M, 420, 8.5, font, grey);
    if (r.comment) lines(r.comment, M, 420, 9);
    y -= 8;
  }
  if (e.actions.length) {
    need(50); y -= 8;
    lines("Improvement actions", M, W - 2 * M, 12, bold);
    for (const a of e.actions) lines(`• ${a}`, M, W - 2 * M, 9.5);
  }
  return Buffer.from(await pdf.save());
}
