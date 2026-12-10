const config = require("./config");
const {runFeeReminders} = require("./handlers/paymentsHandlers");

async function runOnce() {
  if (!config.SUPABASE_URL || !config.SUPABASE_SERVICE_ROLE_KEY) {
    console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY. Exiting scheduler.");
    process.exit(1);
  }
  const res = await runFeeReminders(undefined, "scheduler");
  console.log("Fee reminder job complete:", res);
}

if (process.argv.includes("--once")) {
  runOnce()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Fee reminder run failed:", err);
      process.exit(1);
    });
} else {
  // Background daily loop (09:00 AM IST check every 60 minutes, deduplicated per fee/type/IST date)
  let lastRunDate = "";
  const getIstHourAndDate = () => {
    const now = new Date();
    const date = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Kolkata"}).format(now);
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", {timeZone: "Asia/Kolkata", hour: "2-digit", hour12: false}).format(now)
    );
    return {date, hour};
  };

  console.log("Tution X fee reminder scheduler started (hourly check, runs once daily >= 09:00 IST).");
  setInterval(async () => {
    const {date, hour} = getIstHourAndDate();
    if (hour >= 9 && lastRunDate !== date) {
      try {
        const res = await runFeeReminders(date, "scheduler");
        lastRunDate = date;
        console.log("Scheduled fee reminders ran:", res);
      } catch (err) {
        console.error("Scheduled fee reminders failed:", err && err.message);
      }
    }
  }, 60 * 60 * 1000);
}
