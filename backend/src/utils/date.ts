const defaultReportTimezone = "Europe/Bucharest";
const reportSendHour = 7;
const reportSendMinute = 30;

export function getReportDate(input?: string): string {
  if (input) {
    assertIsoDate(input);
    return input;
  }

  const now = new Date();
  now.setUTCDate(now.getUTCDate() - 1);
  return now.toISOString().slice(0, 10);
}

export function getDateInTimezone(
  timezone: string,
  now: Date = new Date()
): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(now);
}

export function getYesterdayInTimezone(
  timezone: string = defaultReportTimezone,
  now: Date = new Date()
): string {
  const todayInTimezone = getDateInTimezone(timezone, now);
  return getPreviousDate(todayInTimezone);
}

export function isReportSendTime(
  now: Date,
  timezone: string = defaultReportTimezone,
  targetHour = reportSendHour,
  targetMinute = reportSendMinute
): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "numeric",
    minute: "numeric",
    hour12: false
  }).formatToParts(now);

  const hour = Number(parts.find((part) => part.type === "hour")?.value);
  const minute = Number(parts.find((part) => part.type === "minute")?.value);

  return hour === targetHour && minute === targetMinute;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function getPreviousDate(date: string): string {
  assertIsoDate(date);
  const previous = new Date(`${date}T00:00:00.000Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

function assertIsoDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid date format: ${value}. Expected YYYY-MM-DD.`);
  }
}
