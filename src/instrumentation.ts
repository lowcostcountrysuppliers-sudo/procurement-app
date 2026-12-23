// Runs once when the server starts. Starts the hourly background check for
// delivery reminders; it only sends between 08:00 and 20:00 Turkey time (05:00–17:00 UTC).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { runDeliveryReminders, runContractReminders } = await import("@/lib/reminders");
  const { runEvaluationReminders } = await import("@/lib/evaluation-mail");
  const { runSubscriptionNotices } = await import("@/lib/subscription-mail");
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
      const { sent } = await runSubscriptionNotices();
      if (sent) console.log(`Subscription notices sent: ${sent}`);
    } catch (e) {
      console.error("Subscription notices failed:", e instanceof Error ? e.message : e);
    }
  };
  setTimeout(tick, Number(process.env.REMINDERS_FIRST_RUN_MS) || 60_000);
  setInterval(tick, 60 * 60_000);
}
