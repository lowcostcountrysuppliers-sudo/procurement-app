// Runs once when the server starts. Starts the hourly background check for
// delivery reminders; it only sends between 08:00 and 20:00 Turkey time (05:00–17:00 UTC).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { runDeliveryReminders, runContractReminders } = await import("@/lib/reminders");
  const { runEvaluationReminders } = await import("@/lib/evaluation-mail");
  const { runSubscriptionNotices } = await import("@/lib/subscription-mail");
  const { runExpenseReminders } = await import("@/lib/expense-mail");
  const tick = async () => {
    const h = new Date().getUTCHours();
    if ((h < 5 || h >= 17) && !process.env.REMINDERS_ALL_DAY) return;
    try {
      const { sent } = await runDeliveryReminders();
      if (sent) console.log(`Delivery reminders sent: ${sent}`);
      const contracts = await runContractReminders();
      if (contracts.sent) console.log(`Contract reminders sent: ${contracts.sent}`);
    } catch (e) {
      console.error("Delivery reminders failed:", e instanceof Error ? e.message : e);
    }
    try {
      const { sent } = await runEvaluationReminders();
      if (sent) console.log(`Evaluation reminders sent: ${sent}`);
    } catch (e) {
      console.error("Evaluation reminders failed:", e instanceof Error ? e.message : e);
    }
    try {
      const { sent } = await runExpenseReminders();
      if (sent) console.log(`Expense reminders sent: ${sent}`);
    } catch (e) {
      console.error("Expense reminders failed:", e instanceof Error ? e.message : e);
    }
    try {
      const { sent } = await runSubscriptionNotices();
      if (sent) console.log(`Subscription notices sent: ${sent}`);
    } catch (e) {
      console.error("Subscription notices failed:", e instanceof Error ? e.message : e);
    }
  };
  // Tickets: every company chose its own time of day, so this looks every 5 minutes.
  const { runTicketEmails } = await import("@/lib/ticket-mail");
  const tickets = async () => {
    try {
      const { sent } = await runTicketEmails();
      if (sent) console.log(`Ticket emails sent: ${sent}`);
    } catch (e) {
      console.error("Ticket emails failed:", e instanceof Error ? e.message : e);
    }
  };
  setTimeout(tickets, 20_000);
  setInterval(tickets, 5 * 60_000);
  // Xero and QuickBooks: day and night, so that a payment is seen within the hour.
  const { runBooks } = await import("@/lib/books-sync");
  let busy = false;
  const books = async () => {
    if (busy) return;
    busy = true;
    try {
      const { sent, paid } = await runBooks();
      if (sent || paid) console.log(`Accounting: ${sent} sent, ${paid} paid`);
    } catch (e) {
      console.error("Accounting failed:", e instanceof Error ? e.message : e);
    } finally { busy = false; }
  };
  setTimeout(books, Number(process.env.REMINDERS_FIRST_RUN_MS) || 40_000);
  setInterval(books, 5 * 60_000);
  // Exchange rates are checked every hour, day and night; the check stops early when they are up to date.
  const { updateRates } = await import("@/lib/rates");
  const rates = async () => {
    try {
      const { added } = await updateRates();
      if (added) console.log(`Exchange rates added: ${added}`);
    } catch (e) {
      console.error("Exchange rates could not be updated:", e instanceof Error ? e.message : e);
    }
  };
  setTimeout(rates, 5_000);
  setInterval(rates, 60 * 60_000);
  setTimeout(tick, Number(process.env.REMINDERS_FIRST_RUN_MS) || 60_000);
  setInterval(tick, 60 * 60_000);
}
