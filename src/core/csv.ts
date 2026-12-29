// Lists to download, for a spreadsheet: RFC 4180, with a header row.

/** A spreadsheet reads what begins with = + - @ as a formula, and it may come from a stranger. */
const cell = (v: string): string => {
  const safe = /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
  return /[",\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
};
export const csvOf = (header: string[], rows: string[][]): string => [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
