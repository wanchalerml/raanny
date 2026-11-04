// Bangkok calendar date (FR-R21). Thailand has no daylight saving time, so UTC+7 holds all year.
const BKK_OFFSET_MS = 7 * 60 * 60 * 1000;

/** 'YYYY-MM-DD' in Asia/Bangkok for a moment given in milliseconds since the epoch. */
export function bkkDate(ms: number): string {
  if (!Number.isFinite(ms)) throw new Error("bkkDate: not a finite time");
  return new Date(ms + BKK_OFFSET_MS).toISOString().slice(0, 10);
}

/** The same calculation as SQL, for queries that group by Bangkok day. */
export const BKK_DATE_SQL = (column: string) => `date(${column} / 1000, 'unixepoch', '+7 hours')`;
