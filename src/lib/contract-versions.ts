import "server-only";
import { db } from "@/lib/db";
import { ALLOWED_CONTRACT_FILES, textFromFile } from "@/lib/contract-files";

export async function addVersion(contractId: string, v: { source: string; byName: string; byUserId?: string | null; note?: string | null; file?: File | null; text?: string | null }) {
  let data: Uint8Array<ArrayBuffer> | null = null, text = v.text ?? null, fileName: string | null = null, mime: string | null = null, size: number | null = null;
  if (v.file) {
    data = new Uint8Array(await v.file.arrayBuffer());
    const buf = Buffer.from(data); fileName = v.file.name.slice(0, 200); mime = v.file.type || "application/octet-stream"; size = v.file.size;
    text = await textFromFile(v.file.name, buf).catch(() => null);
  }
  for (let i = 0; i < 3; i++) {
    const last = await db.contractVersion.findFirst({ where: { contractId }, orderBy: { versionNo: "desc" }, select: { versionNo: true } });
    try {
      return await db.contractVersion.create({ data: { contractId, versionNo: (last?.versionNo ?? 0) + 1, source: v.source, fileName, mime, size, data, text, note: v.note ?? null, byName: v.byName, byUserId: v.byUserId ?? null } });
    } catch (e) {
      if (!(typeof e === "object" && e && "code" in e && e.code === "P2002")) throw e;
    }
  }
  throw new Error("Could not save the version, please try again.");
}

export function checkContractFile(f: FormDataEntryValue | null): File | string {
  if (!(f instanceof File) || !f.size) return "Choose a file.";
  if (!ALLOWED_CONTRACT_FILES.test(f.name)) return "Upload a Word (.docx), PDF or text file. Old .doc files: save as .docx first.";
  if (f.size > 20 * 1024 * 1024) return "The file is larger than 20 MB.";
  return f;
}


// File to download for a version: the uploaded file, or a Word file made from template text.
export async function versionDownload(v: { versionNo: number; data: Uint8Array | null; mime: string | null; fileName: string | null; text: string | null }, c: { number: string; name: string }) {
  const { fileResponse } = await import("@/lib/files");
  if (v.data && v.fileName) return fileResponse({ data: v.data, mime: v.mime ?? "application/octet-stream", fileName: v.fileName });
  const { textToDocx, DOCX_MIME } = await import("@/lib/contract-files");
  const safe = `${c.number} ${c.name}`.replace(/[^\p{L}\p{N} ._-]/gu, "").slice(0, 80);
  return fileResponse({ data: await textToDocx(c.name, v.text ?? ""), mime: DOCX_MIME, fileName: `${safe} v${v.versionNo}.docx` });
}
