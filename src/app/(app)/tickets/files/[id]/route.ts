import { getCurrentUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { fileResponse } from "@/lib/files";
import { ticketsOn, ticketWhere } from "@/lib/tickets";

// A photo or PDF of a ticket: only for the people who may read the ticket.
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser(), { id } = await params;
  if (!user || !ticketsOn(user)) return new Response("Not allowed", { status: 403 });
  const f = await db.ticketFile.findFirst({ where: { id, ticket: { is: ticketWhere(user) } } });
  return f ? fileResponse(f, true) : new Response("Not found", { status: 404 });
}
