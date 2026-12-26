// What the sentences of Keelzen say to an agent: the calls, as it makes them, like redirects.set {"from":"/a","to":"/b"}, and the fields of an input. The shell prints
// commands to copy and options in their place (src/entry/shell.ts). In such a sentence can also stand words of another website that only look like a call, so it has to know
// which ones Keelzen itself has written.
import { shown } from './util.js';

let written: { calls: Set<string>; words: Map<string, string> } | undefined;
/** The calls that were written since somebody asked for them the first time, and the words for an agent with those for a shell. A server never asks, so it keeps none. */
export const callsWritten = (): { calls: Set<string>; words: Map<string, string> } => (written ??= { calls: new Set(), words: new Map() });
/** A call within a sentence. */
export function sayCall(cmd: string, input: object): string {
  const text = `${cmd} ${JSON.stringify(input)}`;
  written?.calls.add(shown(text));
  return text;
}
/** Words within a sentence that only an agent can use, and what somebody in a shell reads there. */
export function inShell(agent: string, shell: string): string {
  written?.words.set(shown(agent), shell);
  return agent;
}
