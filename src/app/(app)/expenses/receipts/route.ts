import { after } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { expenseAccess, expenseSettings, expensesOn } from "@/lib/expenses";
import { readReceipt, startReading } from "@/lib/receipt-ai";
import { receiptFile } from "@/lib/receipt-file";

// One receipt per request, so 20 photos from a phone do not fail together. Each becomes an expense that is not sent yet.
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
  const read = await startReading(companyId);
  const e = await db.expense.create({ data: { tenantId: user.tenantId, companyId, userId: user.id, tripId, currencyCode: company!.currencyCode, reading: read ? "READING" : "NONE", file: { create: file } } });
  if (read) after(() => readReceipt(e.id));
  return Response.json({ id: e.id });
}
