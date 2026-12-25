// The calls that a sentence of Keelzen names, as an agent makes them: redirects.set {"from":"/a","to":"/b"}. The shell prints them as commands to copy (src/entry/shell.ts).
// In such a sentence can also stand words of another website that only look like a call, so it has to know which ones Keelzen itself has written.
import { shown } from './util.js';

let written: Set<string> | undefined;
/** The calls that were written since somebody asked for them the first time. A server never does, so it keeps none. */
export const callsWritten = (): Set<string> => (written ??= new Set());
/** A call within a sentence. */
export function sayCall(cmd: string, input: object): string {
  const text = `${cmd} ${JSON.stringify(input)}`;
  written?.add(shown(text));
  return text;
}
