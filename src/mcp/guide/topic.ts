// What a topic of the agent guide is. The main guide (../skill.ts) stays short enough to be read whole; a topic holds what only some
// sites need, and an agent reads it when it gets there.

/** The installation and the site that a text is for. */
export interface Place {
  origin: string;
  slug: string;
  /** The biggest request, and the biggest file that fits into one as base64 (uploadLimits). */
  bodyMB: number;
  fileMB: number;
}

export interface Topic {
  /** Its name in site.guide {topic} and in the address /_kz/agent/<id>.md. */
  id: string;
  title: string;
  /** Ends the sentence "Read it before you …". One line: agents see it in the main guide and in the list of tools. */
  before: string;
  /**
   * Markdown without a title. It comes after the main guide and repeats nothing of it. Every call written as `tool_name {json}` works
   * on the site of the main guide when they run from top to bottom; tests/guide.test.ts does that.
   */
  text(at: Place): string;
}

/** A tool call as the guide shows it. */
export const call = (tool: string, input: unknown) => `${tool} ${JSON.stringify(input)}`;
