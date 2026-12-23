// Lead request body parsing shared by the Node server (POST /_kz/lead) and the Cloudflare Worker, so both targets accept
// the same body types: application/json (an object), multipart/form-data (text fields only) and
// application/x-www-form-urlencoded (also the fallback for any other or missing content type). Repeated keys become
// arrays (multi-select checkboxes), capped at MAX_VALUES_PER_KEY. Kept dependency-free: the Worker bundles it.
import { KzError } from './errors.js';

export const MAX_VALUES_PER_KEY = 200;

function add(out: Record<string, unknown>, k: string, v: string) {
  const cur = out[k];
  if (cur === undefined) out[k] = v;
  else if (Array.isArray(cur)) { if (cur.length < MAX_VALUES_PER_KEY) cur.push(v); }
  else out[k] = [cur as string, v];
}

/**
 * Parse a lead body already read (and size-capped) as text. Throws KzError `lead_file_unsupported` when a multipart
 * body carries a file (empty file inputs, which browsers always send, are ignored); any other failure throws a plain
 * Error that callers report as `invalid_body`.
 */
export async function parseLeadBody(raw: string, contentType: string): Promise<Record<string, unknown>> {
  const type = contentType.toLowerCase();
  if (type.includes('application/json')) {
    const v = JSON.parse(raw || '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object');
    return v as Record<string, unknown>;
  }
  const out: Record<string, unknown> = {};
  if (type.includes('multipart/form-data')) {
    // The platform's own multipart parser (undici on Node, workerd on Cloudflare); needs the boundary from the header.
    const form = await new Response(raw, { headers: { 'content-type': contentType } }).formData();
    for (const [k, v] of form) {
      if (typeof v === 'string') { add(out, k, v); continue; }
      const file = v as { name?: string; size?: number };
      if (!file.name && !file.size) continue;
      throw new KzError('lead_file_unsupported', 'This form does not accept file uploads.', 'Send text fields only: remove the file input from the form.', k);
    }
    return out;
  }
  for (const [k, v] of new URLSearchParams(raw)) add(out, k, v);
  return out;
}
