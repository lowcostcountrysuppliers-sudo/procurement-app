import "server-only";
import { createHash } from "node:crypto";
import { degrees, PDFDocument } from "pdf-lib";
import sharp from "sharp";

export const MAX_RECEIPT_MB = 10;

// Looks at the first bytes, because the name and type that a browser sends can be wrong.
function sniff(b: Uint8Array) {
  const at = (i: number, s: string) => [...s].every((c, j) => b[i + j] === c.charCodeAt(0));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && at(1, "PNG")) return "image/png";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  if (at(0, "%PDF-")) return "application/pdf";
  return null;
}

export async function receiptFile(f: File) {
  if (f.size > MAX_RECEIPT_MB * 1024 * 1024) return { error: `${f.name} is larger than ${MAX_RECEIPT_MB} MB.` };
  const data = new Uint8Array(await f.arrayBuffer()), mime = sniff(data);
  if (!mime) return { error: `${f.name} is not a photo (JPG, PNG, WebP) or PDF. Save it in one of these formats and try again.` };
  return { fileName: f.name.slice(-150) || "receipt", mime, size: data.length, hash: hashOf(data), data };
}

const hashOf = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");
// A receipt that the app cut out of a scanned page.
export const pictureFile = (picture: Buffer, fileName: string) => {
  const data = new Uint8Array(picture);
  return { fileName: fileName.slice(-150), mime: "image/jpeg", size: data.length, hash: hashOf(data), data };
};

// Turns a receipt clockwise by 90, 180 or 270 degrees. The hash stays that of the uploaded file, so the same upload is still
// found as a duplicate. Null when it cannot be turned.
export async function turnReceipt(file: { data: Uint8Array; mime: string }, turn: number, byPerson = false) {
  try {
    if (file.mime === "application/pdf") {
      const pdf = await PDFDocument.load(file.data);
      if (pdf.getPageCount() !== 1) return null;
      const page = pdf.getPage(0);
      page.setRotation(degrees((page.getRotation().angle + turn) % 360));
      const data = new Uint8Array(await pdf.save());
      return { data, size: data.length };
    }
    // Phones save which way is up next to the photo, and the browser already shows it that way.
    const upright = ((await sharp(file.data).metadata()).orientation ?? 1) === 1;
    if (!upright && !byPerson) return null;
    const straight = upright ? file.data : await sharp(file.data).autoOrient().toBuffer();
    const data = new Uint8Array(await sharp(straight).rotate(turn).flatten({ background: "#fff" }).jpeg({ quality: 90 }).toBuffer());
    return { data, size: data.length, mime: "image/jpeg" };
  } catch {
    return null;
  }
}
