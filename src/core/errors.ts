// Structured errors for every entry point (HTTP, MCP, CLI): {code, message, fix, field?}. `fix` says how to recover.
export interface KzErrorShape {
  code: string;
  message: string;
  fix: string;
  field?: string;
  /** Field-level messages (form submissions): field name → message. */
  fields?: Record<string, string>;
  data?: unknown;
}

export class KzError extends Error {
  code: string;
  fix: string;
  field?: string;
  fields?: Record<string, string>;
  data?: unknown;
  constructor(code: string, message: string, fix: string, field?: string, data?: unknown) {
    super(message);
    this.code = code;
    this.fix = fix;
    this.field = field;
    this.data = data;
  }
  toJSON(): KzErrorShape {
    const o: KzErrorShape = { code: this.code, message: this.message, fix: this.fix };
    if (this.field) o.field = this.field;
    if (this.fields) o.fields = this.fields;
    if (this.data !== undefined) o.data = this.data;
    return o;
  }
}

export const fail = (code: string, message: string, fix: string, field?: string, data?: unknown): never => {
  throw new KzError(code, message, fix, field, data);
};

export type Result<T = unknown> = { ok: true; data: T } | { ok: false; error: KzErrorShape };
