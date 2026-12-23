// The setup key of a Node installation that has none in KEELZEN_SETUP_KEY: made once, kept in <data>/setup-key, so the address
// printed at start stays the same until the setup is done.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function storedSetupKey(dataDir: string): string {
  const file = path.join(dataDir, 'setup-key');
  const kept = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim() : '';
  if (kept) return kept;
  const key = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(file, key + '\n', { mode: 0o600 });
  return key;
}
