const KST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function nowIso(): string {
  return new Date().toISOString();
}

export function toKstDateString(date: Date = new Date()): string {
  const shifted = new Date(date.getTime() + KST_OFFSET_MS);
  return shifted.toISOString().slice(0, 10);
}

export function toKstDisplayTimestamp(date: Date = new Date()): string {
  const shifted = new Date(date.getTime() + KST_OFFSET_MS);
  return shifted.toISOString().replace('T', ' ').slice(0, 19) + ' KST';
}

export function normalizeIsoDate(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (!trimmed) return null;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function daysBetweenIso(fromIso: string | null, toDate: Date = new Date()): number {
  if (!fromIso) return 999;
  const from = new Date(fromIso);
  if (Number.isNaN(from.getTime())) return 999;
  return Math.max(0, (toDate.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
}

export function subtractDaysIso(days: number, fromDate: Date = new Date()): string {
  return new Date(fromDate.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}
