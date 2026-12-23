// Silence Node's one-line "SQLite is an experimental feature" warning; every other warning still prints.
let installed = false;
export function quietSqliteWarning(): void {
  if (installed) return;
  installed = true;
  const orig = process.emitWarning.bind(process);
  process.emitWarning = ((w: string | Error, ...rest: unknown[]) => {
    const msg = typeof w === 'string' ? w : w?.message;
    if (/SQLite is an experimental feature/i.test(msg ?? '')) return;
    return (orig as (...a: unknown[]) => void)(w, ...rest);
  }) as typeof process.emitWarning;
}
