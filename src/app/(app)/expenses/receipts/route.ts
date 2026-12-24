import { after } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { expenseAccess, expenseSettings, expensesOn } from "@/lib/expenses";
import { readReceipt, startReading } from "@/lib/receipt-ai";
import { pictureFile, receiptFile } from "@/lib/receipt-file";
import { splitReceipts } from "@/lib/receipt-split";

// One file per request, so 20 photos from a phone do not fail together. Each receipt becomes an expense that is not sent yet;
// a scanned page with several receipts becomes several expenses.
export async function POST(req: Request) {
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return Response.json({ error: "Not allowed" }, { status: 403 });
  const user = await getCurrentUser();
  if (!user || !expensesOn(user)) return Response.json({ error: "Please sign in again." }, { status: 403 });
  const { companyId, company } = await expenseAccess(user);
  await expenseSettings(companyId);
  let form: FormData;
  try { form = await req.formData(); } catch { return Response.json({ error: "The upload was interrupted. Please try again." }, { status: 400 }); }
  const upload = form.get("file");
  if (!(upload instanceof File) || !upload.size) return Response.json({ error: "Choose a file." }, { status: 400 });
  const file = await receiptFile(upload);
  if ("error" in file) return Response.json(file, { status: 400 });
  const tripId = String(form.get("tripId") ?? "") || null;
  if (tripId && !(await db.expenseTrip.count({ where: { id: tripId, userId: user.id } }))) return Response.json({ error: "Trip not found." }, { status: 400 });
  if ((await db.expense.count({ where: { userId: user.id, claimId: null } })) >= 300) return Response.json({ error: "You have 300 expenses that are not sent. Send or delete some first." }, { status: 400 });
  const parts = form.get("split") === "no" ? null : await splitReceipts(file);
  const files = parts ? parts.map((data, i) => pictureFile(data, `${file.fileName.replace(/\.[^.]+$/, "")} (${i + 1} of ${parts.length}).jpg`)) : [file];
  const read = await startReading(companyId);
  const made = await db.$transaction(files.map((f) => db.expense.create({ select: { id: true }, data: { tenantId: user.tenantId, companyId, userId: user.id, tripId, currencyCode: company!.currencyCode, reading: read ? "READING" : "NONE", file: { create: f } } })));
  if (read) after(() => Promise.all(made.map((e) => readReceipt(e.id))));
  return Response.json({ ids: made.map((e) => e.id) });
}
