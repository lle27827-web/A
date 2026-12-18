const RETENTION_YEARS = 5;

function vietnamDateParts(now: Date, timeZone: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now).map((part) => [part.type, part.value]));
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
  };
}

/** The inclusive cutoff date, measured as five rolling years in the business timezone. */
export function retentionCutoffDate(now = new Date(), timeZone = "Asia/Ho_Chi_Minh"): string {
  const today = vietnamDateParts(now, timeZone);
  const year = today.year - RETENTION_YEARS;
  const lastDay = new Date(Date.UTC(year, today.month, 0)).getUTCDate();
  const day = Math.min(today.day, lastDay);
  return `${year}-${String(today.month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function isWithinRetention(date: string, now = new Date(), timeZone = "Asia/Ho_Chi_Minh"): boolean {
  return date >= retentionCutoffDate(now, timeZone);
}
