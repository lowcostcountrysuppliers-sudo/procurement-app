import "server-only";
import { db } from "@/lib/db";

export const INVITE_VALID_DAYS = 30;
export const TRIAL_LENGTHS = [14, 30, 60, 90] as const;

type Dates = { acceptedAt: Date | null; cancelledAt: Date | null; expiresAt: Date };
export const invitationStatus = (i: Dates) => (i.acceptedAt ? "Signed up" : i.cancelledAt ? "Cancelled" : i.expiresAt < new Date() ? "Expired" : "Waiting");

// The open invitation for a link, or for an email address when someone signs up without using the link.
export async function findInvitation(by: { token: string } | { email: string }) {
  return db.customerInvitation.findFirst({ where: { ...by, acceptedAt: null, cancelledAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" } });
}
