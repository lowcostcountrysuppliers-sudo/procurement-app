import "server-only";
import nodemailer from "nodemailer";

// Email goes out through any SMTP service (Brevo on our server). Without SMTP settings
// the app keeps working and just skips emails, so local development needs nothing.
export const APP_URL = (process.env.APP_URL || "https://app.bideg.com").replace(/\/$/, "");

let transport: nodemailer.Transporter | null | undefined;
function getTransport() {
  if (transport !== undefined) return transport;
  const { SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS } = process.env;
  transport = SMTP_HOST && SMTP_USER && SMTP_PASS
    ? nodemailer.createTransport({ host: SMTP_HOST, port: Number(SMTP_PORT || 587), secure: Number(SMTP_PORT) === 465, auth: { user: SMTP_USER, pass: SMTP_PASS } })
    : null;
  return transport;
}

export function emailEnabled() {
  return !!getTransport();
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

// "cem kocaturk" -> "Cem Kocaturk". Words that already have capitals ("McDonald") stay as typed.
export function nameCase(s: string) {
  return s.trim().split(/\s+/).map((w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

// closing: who signs the email (default "Procurement team"); false when the lines already sign it.
export type Mail = { retryNo?: number; to: string | string[]; subject: string; lines: string[]; button?: { label: string; url: string }; replyTo?: string; fromName?: string; closing?: string | false };

// Plain, readable emails: a few paragraphs and one button. Never throws: an email
// problem must not stop the user's action. Returns false when nothing was sent.
export async function sendMail(m: Mail): Promise<boolean> {
  const to = [...new Set([m.to].flat().filter(Boolean))];
  const t = getTransport();
  if (!t || !to.length) return false;
  const closing = m.closing === false ? [] : ["Thank you.", `Regards,\n${m.closing || "Procurement team"}`];
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0f172a;max-width:560px">
${m.lines.map((l) => `<p style="margin:0 0 12px">${esc(l).replace(/\n/g, "<br>")}</p>`).join("\n")}
${m.button ? `<p style="margin:20px 0"><a href="${esc(m.button.url)}" style="background:#1d4ed8;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none;display:inline-block">${esc(m.button.label)}</a></p>
<p style="margin:0 0 12px;font-size:12px;color:#64748b">Or open this link: ${esc(m.button.url)}</p>` : ""}
${closing.map((l) => `<p style="margin:0 0 12px">${esc(l).replace(/\n/g, "<br>")}</p>`).join("\n")}
</div>`;
  const text = [...m.lines, ...(m.button ? [`${m.button.label}: ${m.button.url}`] : []), ...closing].join("\n\n");
  // Short problems (e.g. a DNS lookup failing, or the mail service saying "try later") are retried twice.
  for (let attempt = 1; ; attempt++) {
    try {
      await t.sendMail({
        from: { name: m.fromName || process.env.MAIL_FROM_NAME || "Procurement", address: process.env.MAIL_FROM || "noreply@bideg.com" },
        to, subject: m.subject, html, text, replyTo: m.replyTo,
      });
      if (attempt > 1) console.log("Email sent after retry:", m.subject);
      return true;
    } catch (e) {
      const { code = "", responseCode = 0 } = (e ?? {}) as { code?: string; responseCode?: number };
      // SMTP answers 400-499 mean "try again later", e.g. 454 "Temporary authentication failure" from Brevo.
      const temporary = (responseCode >= 400 && responseCode < 500) || /ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|ECONNREFUSED|ESOCKET|ECONNECTION|EDNS/.test(`${code} ${e instanceof Error ? e.message : ""}`);
      if (temporary && attempt < 3) { await new Promise((r) => setTimeout(r, attempt * 3000)); continue; }
      console.error("Email failed:", m.subject, e instanceof Error ? e.message : e);
      // Still a temporary problem: keep trying in the background for about an hour.
      if (temporary && !m.retryNo) retryLater({ ...m, to }, 1);
      return false;
    }
  }
}

const RETRY_MINUTES = [1, 5, 15, 40];
function retryLater(m: Mail, n: number) {
  if (n > RETRY_MINUTES.length) return;
  setTimeout(async () => {
    const t = getTransport();
    if (!t) return;
    try {
      await sendMail({ ...m, retryNo: n }).then((ok) => {
        if (ok) console.log(`Email sent on retry ${n}:`, m.subject);
        else retryLater(m, n + 1);
      });
    } catch { retryLater(m, n + 1); }
  }, RETRY_MINUTES[n - 1] * 60_000).unref?.();
}
