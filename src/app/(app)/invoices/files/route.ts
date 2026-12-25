import { after } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { invoiceReader, readInvoice } from "@/lib/invoice-ai";
import { invoiceAccess, invoiceSettings, invoicesOn, log } from "@/lib/invoices";
import { receiptFile } from "@/lib/receipt-file";

// One file per request. Each file becomes one invoice that Finance checks before it is compared.
export async function POST(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return Response.json({ error: "Not allowed" }, { status: 403 });
  const user = await getCurrentUser(), access = user && invoicesOn(user) ? await invoiceAccess(user) : null;
  if (!user || !access?.finance) return Response.json({ error: "Please sign in again as Finance." }, { status: 403 });
  let form: FormData;
  try { form = await req.formData(); } catch { return Response.json({ error: "The upload was interrupted. Please try again." }, { status: 400 }); }
  const upload = form.get("file");
  if (!(upload instanceof File) || !upload.size) return Response.json({ error: "Choose a file." }, { status: 400 });
  const file = await receiptFile(upload);
  if ("error" in file) return Response.json(file, { status: 400 });
  const same = await db.invoiceFile.findFirst({ where: { hash: file.hash, isMain: true, invoice: { companyId: access.companyId, status: { not: "CANCELLED" } } }, select: { invoice: { select: { number: true, supplierName: true, status: true } } } });
  if (same) return Response.json({ error: `${file.fileName} is already here${same.invoice.number ? ` as invoice ${same.invoice.number}` : ""}, so it was not added again.` }, { status: 400 });
  const settings = await invoiceSettings(access.companyId), read = invoiceReader() && settings.aiReading;
  const { size, hash, data, mime, fileName } = file;
  const inv = await db.invoice.create({ select: { id: true, number: true }, data: { tenantId: user.tenantId, companyId: access.companyId, currencyCode: access.company!.currencyCode, createdById: user.id, reading: read ? "READING" : "NONE", files: { create: { isMain: true, fileName, mime, size, hash, data, uploadedById: user.id } } } });
  await log(user, inv, "uploaded");
  if (read) after(() => readInvoice(inv.id));
  return Response.json({ id: inv.id });
}
