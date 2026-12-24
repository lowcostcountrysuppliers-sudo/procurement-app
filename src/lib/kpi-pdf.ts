import "server-only";

export type KpiPdf = { company: string; title: string; subtitle: string; tiles: { label: string; value: string; note: string }[]; head: string[]; rows: string[][]; bars: { achieved: number; agreed: number }[]; notes: string[] };

// One landscape page (or more) for managers: the main numbers and one line per person.
export async function kpiPdf(k: KpiPdf): Promise<Buffer> {
  const { PDFDocument, rgb } = await import("pdf-lib");
  const fontkit = (await import("@pdf-lib/fontkit")).default;
  const { readFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const dir = path.join(process.cwd(), "assets", "fonts"), pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const [font, bold] = await Promise.all(["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"].map(async (f) => pdf.embedFont(await readFile(path.join(dir, f)), { subset: true })));
  const W = 842, H = 595, M = 40, ink = rgb(0.06, 0.09, 0.16), grey = rgb(0.39, 0.45, 0.55), rule = rgb(0.89, 0.91, 0.94), navy = rgb(0.05, 0.16, 0.32), blue = rgb(0.11, 0.31, 0.85), light = rgb(0.58, 0.77, 0.99);
  pdf.setTitle(`${k.title}, ${k.company}`);
  let page = pdf.addPage([W, H]), y = H - M;
  const cut = (t: string, w: number, size: number, f = font) => { let out = t; while (out && f.widthOfTextAtSize(out, size) > w) out = out.slice(0, -1); return out === t ? t : `${out.slice(0, -1)}…`; };
  const put = (t: string, x: number, top: number, size: number, f = font, color = ink, w = 400) => page.drawText(cut(t, w, size, f), { x, y: top - size, size, font: f, color });
  put(k.title, M, y, 20, bold); put(k.company, M, y - 27, 10, font, grey); put(k.subtitle, M, y - 41, 10, font, grey);
  y -= 66;
  const tw = (W - 2 * M - 12 * (k.tiles.length - 1)) / k.tiles.length;
  k.tiles.forEach((t, i) => { const x = M + i * (tw + 12); page.drawRectangle({ x, y: y - 66, width: tw, height: 66, color: navy }); put(t.label, x + 12, y - 10, 9, font, light, tw - 20); put(t.value, x + 12, y - 24, 18, bold, rgb(1, 1, 1), tw - 20); put(t.note, x + 12, y - 48, 8, font, light, tw - 20); });
  y -= 88;
  // Name, numbers, a progress bar after the third number, then the other KPIs.
  const nameW = 170, barW = 120, numW = (W - 2 * M - nameW - barW) / (k.head.length - 1);
  const xOf = (i: number) => M + nameW + (i - 1) * numW + (i > 3 ? barW : 0);
  const row = (cells: string[], size: number, f: typeof font, color: typeof ink) => cells.forEach((t, i) => { if (!i) return put(t, M, y, size, f, color, nameW - 8); const s = cut(t, numW - 8, size, f); page.drawText(s, { x: xOf(i) + numW - 8 - f.widthOfTextAtSize(s, size), y: y - size, size, font: f, color }); });
  const head = () => { row(k.head, 8.5, font, grey); y -= 18; };
  head();
  k.rows.forEach((r, i) => {
    if (y < M + 50) { page = pdf.addPage([W, H]); y = H - M; head(); }
    page.drawLine({ start: { x: M, y: y + 4 }, end: { x: W - M, y: y + 4 }, thickness: 0.7, color: rule });
    row(r, 10, font, ink);
    const x = xOf(3) + numW + 4, w = barW - 20, b = k.bars[i];
    page.drawRectangle({ x, y: y - 9, width: w, height: 7, color: rule });
    if (b.agreed > 0) page.drawRectangle({ x, y: y - 9, width: w * Math.min(1, b.agreed), height: 7, color: light });
    if (b.achieved > 0) page.drawRectangle({ x, y: y - 9, width: w * Math.min(1, b.achieved), height: 7, color: blue });
    y -= 24;
  });
  y -= 6;
  for (const n of k.notes) { if (y < M) { page = pdf.addPage([W, H]); y = H - M; } put(n, M, y, 8, font, grey, W - 2 * M); y -= 13; }
  return Buffer.from(await pdf.save());
}
