const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const MAX_LOAN_DAYS = 30;

/** Today's calendar day in UTC, as "YYYY-MM-DD". */
export function today(now = Date.now()): string {
  return new Date(now).toISOString().slice(0, 10);
}

export function isValidDay(value: string): boolean {
  if (!ISO_DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** Inclusive ranges overlap when each one starts before the other ends. */
export function rangesOverlap(
  a: { startDate: string; endDate: string },
  b: { startDate: string; endDate: string },
): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

/** Returns an error message, or null when the range is acceptable. */
export function validateRange(startDate: string, endDate: string, now = Date.now()): string | null {
  if (!isValidDay(startDate) || !isValidDay(endDate)) return "Dates must be YYYY-MM-DD";
  if (endDate < startDate) return "End date is before start date";
  if (startDate < today(now)) return "Start date is in the past";
  if (daysBetween(startDate, endDate) + 1 > MAX_LOAN_DAYS) {
    return `Loans are limited to ${MAX_LOAN_DAYS} days`;
  }
  return null;
}
