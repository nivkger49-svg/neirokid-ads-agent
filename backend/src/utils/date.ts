export function getReportDate(input?: string): string {
  if (input) {
    assertIsoDate(input);
    return input;
  }

  const now = new Date();
  now.setUTCDate(now.getUTCDate() - 1);
  return now.toISOString().slice(0, 10);
}

export function nowIso(): string {
  return new Date().toISOString();
}

function assertIsoDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Invalid date format: ${value}. Expected YYYY-MM-DD.`);
  }
}
