import "server-only";
import sharp from "sharp";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from "pdf-lib";

// People often scan several till receipts on one page. This finds them and cuts the page, so that each receipt becomes its own expense.
// It only cuts when it is sure: a white page with two or more long strips next to each other. Everything else stays as it is.

const SIDE = 1000; // the page is examined at this size
const MAX_PIXELS = 60_000_000; // an A4 page at 600 dpi is 35 million
type Box = { left: number; top: number; width: number; height: number };
type Strip = { id: number; x0: number; x1: number; y0: number; y1: number; ink: number };

// Finds strips that run from top to bottom. A page with sideways receipts is turned before it comes here.
function strips(dark: Uint8Array, w: number, h: number, mm: number) {
  // Text is joined over blank parts of the same receipt, but not over the gap to the next one.
  const joined = new Uint8Array(w * h), down = Math.round(11 * mm), side = Math.max(1, Math.round(1.2 * mm));
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) if (dark[y * w + x]) { if (y - last <= 2 * down) for (let k = last + 1; k < y; k++) joined[k * w + x] = 1; joined[y * w + x] = 1; last = y; }
  }
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) if (joined[y * w + x] === 1) { if (x - last <= 2 * side) for (let k = last + 1; k < x; k++) joined[y * w + k] ||= 2; last = x; }
  }
  const label = new Int32Array(w * h), found: Strip[] = [], stack: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!joined[i] || label[i]) continue;
    const s: Strip = { id: found.length + 1, x0: w, x1: 0, y0: h, y1: 0, ink: 0 };
    label[i] = s.id; stack.push(i);
    while (stack.length) {
      const p = stack.pop()!, x = p % w, y = (p / w) | 0;
      if (x < s.x0) s.x0 = x; if (x > s.x1) s.x1 = x; if (y < s.y0) s.y0 = y; if (y > s.y1) s.y1 = y;
      s.ink += dark[p];
      for (const [q, ok] of [[p - 1, x > 0], [p + 1, x < w - 1], [p - w, y > 0], [p + w, y < h - 1]] as const) if (ok && joined[q] && !label[q]) { label[q] = s.id; stack.push(q); }
    }
    found.push(s);
  }
  return found;
}

// The receipts on a scanned page, or null when it should stay in one piece.
export async function findReceipts(image: Buffer): Promise<{ turned: boolean; boxes: Box[] } | null> {
  const meta = await sharp(image, { limitInputPixels: MAX_PIXELS }).metadata();
  if (!meta.width || !meta.height || Math.min(meta.width, meta.height) < 900) return null;
  const { data, info } = await sharp(image, { limitInputPixels: MAX_PIXELS }).resize({ width: SIDE, height: SIDE, fit: "inside" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, scale = Math.min(meta.width / W, meta.height / H);
  let white = 0;
  for (const v of data) if (v > 235) white++;
  if (white / data.length < 0.6) return null; // a photo, not a scan
  const mm = Math.max(W, H) / 297;
  for (const turned of [false, true]) {
    const w = turned ? H : W, h = turned ? W : H, dark = new Uint8Array(w * h), edge = Math.round(4 * mm); // the edge holds shadows of the scanner
    for (let y = edge; y < H - edge; y++) for (let x = edge; x < W - edge; x++) if (data[y * W + x] < 215) dark[turned ? x * w + y : y * w + x] = 1;
    const all = strips(dark, w, h, mm), ink = all.reduce((s, a) => s + a.ink, 0);
    // A till receipt is a long strip, at most 80 mm wide (a little more when it lies askew).
    const found = all.filter((a) => a.ink > ink * 0.05).sort((a, b) => a.x0 - b.x0);
    const good = found.every((a) => { const across = a.x1 - a.x0, long = a.y1 - a.y0; return long > h * 0.35 && across < 92 * mm && across > 25 * mm && long > across * 1.4; });
    if (!good || found.length < 2 || found.length > 6 || found.reduce((s, a) => s + a.ink, 0) < ink * 0.9) continue;
    if (found.some((a, i) => i > 0 && a.x0 < found[i - 1].x1 - 2 * mm)) continue;
    const margin = 6 * mm;
    return {
      turned,
      boxes: found.map((a, i) => {
        // Generous borders, but never into the neighbour.
        const x0 = Math.max(0, a.x0 - margin, i ? (found[i - 1].x1 + a.x0) / 2 : 0), x1 = Math.min(w, a.x1 + margin, i < found.length - 1 ? (a.x1 + found[i + 1].x0) / 2 : w);
        const y0 = Math.max(0, a.y0 - 2 * margin), y1 = Math.min(h, a.y1 + 2 * margin), px = (v: number) => Math.floor(v * scale);
        return turned ? { left: px(y0), top: px(x0), width: px(y1 - y0), height: px(x1 - x0) } : { left: px(x0), top: px(y0), width: px(x1 - x0), height: px(y1 - y0) };
      }),
    };
  }
  return null;
}

// The scanned pictures inside a PDF, one per page. Null when a page is more than one picture, such as an invoice made on a computer.
export async function scannedPages(pdf: Uint8Array): Promise<Buffer[] | null> {
  const doc = await PDFDocument.load(pdf).catch(() => null);
  if (!doc || !doc.getPageCount() || doc.getPageCount() > 20) return null;
  const out: Buffer[] = [];
  for (const page of doc.getPages()) {
    const objects = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    const streams = objects ? objects.keys().map((k) => objects.lookup(k)) : [];
    const image = streams[0];
    if (streams.length !== 1 || !(image instanceof PDFRawStream)) return null;
    const filter = image.dict.lookup(PDFName.of("Filter")), name = filter instanceof PDFArray ? (filter.size() === 1 ? filter.lookup(0) : null) : filter;
    if (name !== PDFName.of("DCTDecode")) return null; // only pictures saved as JPEG
    const size = ["Width", "Height"].map((k) => image.dict.lookupMaybe(PDFName.of(k), PDFNumber)?.asNumber() ?? 0), { width, height } = page.getSize();
    if (!size[0] || !size[1] || Math.abs(size[0] / size[1] / (width / height) - 1) > 0.05) return null; // does not fill the page
    out.push(Buffer.from(image.getContents()));
  }
  return out;
}

const cut = (image: Buffer, box: Box, turned: boolean) => sharp(image, { limitInputPixels: MAX_PIXELS }).extract(box).rotate(turned ? 90 : 0).flatten({ background: "#fff" }).jpeg({ quality: 85 }).toBuffer();

// One picture per receipt, or null when the file is one receipt (or one invoice) and stays as it was uploaded.
export async function splitReceipts(file: { data: Uint8Array; mime: string }): Promise<Buffer[] | null> {
  try {
    const pages = file.mime === "application/pdf" ? await scannedPages(file.data) : [Buffer.from(file.data)];
    if (!pages) return null;
    const out: Buffer[] = [];
    let several = false;
    for (const page of pages) {
      const found = await findReceipts(page);
      if (!found) { out.push(page); continue; }
      several = true;
      for (const box of found.boxes) out.push(await cut(page, box, found.turned));
    }
    return several ? out : null;
  } catch {
    return null; // a file that cannot be examined is kept as it is
  }
}
