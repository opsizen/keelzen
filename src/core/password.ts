// Passwords of people: how they are stored and which ones are refused. Web Crypto only, the same on Node and Workers, so that an
// installation can move between the two and everybody signs in as before.
import { COMMON_PASSWORDS } from './common-passwords.js';
import { safeEqual, sha256Hex, toHex } from './sha256.js';

/**
 * PBKDF2-HMAC-SHA-256 with 600,000 iterations, what OWASP asks for. Cloudflare takes at most 100,000 in one call, so the result of one
 * call is the input of the next. The kind and the numbers stand beside each hash ("pbkdf2-sha256$6x100000$salt$hash"): when they change
 * here, a password is hashed anew the next time its person signs in (`outdated`).
 */
const ROUNDS = 6;
const ITERATIONS = 100_000;
const KIND = `pbkdf2-sha256$${ROUNDS}x${ITERATIONS}`;
const FORM = /^pbkdf2-sha256\$(\d{1,3})x(\d{1,6})\$([0-9a-f]{32})\$([0-9a-f]{64})$/;

export const MIN_PASSWORD = 12;
/** A longer text is no safer, only slower to read. Counted in the form that is stored (`plain`), and refused, never cut. */
export const MAX_PASSWORD = 200;

/** The same letters typed on another keyboard or system ("é" as one character or as two) are the same password. */
const plain = (password: string) => password.normalize('NFKC');

async function derive(password: string, salt: string, rounds: number, iterations: number): Promise<string> {
  let bytes = new TextEncoder().encode(plain(password));
  const saltBytes = Uint8Array.from(salt.match(/../g)!, (h) => parseInt(h, 16));
  for (let i = 0; i < rounds; i++) {
    const key = await globalThis.crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits']);
    bytes = new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, key, 256));
  }
  return toHex(bytes);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = toHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  return `${KIND}$${salt}$${await derive(password, salt, ROUNDS, ITERATIONS)}`;
}

/** Stands in for the hash of somebody who does not exist or has no password yet. */
const NOBODY = `${KIND}$${'0'.repeat(32)}$${'0'.repeat(64)}`;

/** Whether the password fits. Without a hash it takes as long as with one, so the time does not tell whether an account exists. */
export async function checkPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const own = FORM.exec(stored ?? '');
  const [, rounds, iterations, salt, hash] = own ?? FORM.exec(NOBODY)!;
  // Nobody has such a password (passwordProblem), so it is wrong for every email alike.
  if (plain(password).length > MAX_PASSWORD) return false;
  const same = safeEqual(await derive(password, salt!, Number(rounds), Number(iterations)), hash!);
  return same && !!own;
}

/** Stored with an older kind or fewer iterations than a new one. */
export const outdated = (stored: string) => !stored.startsWith(KIND + '$');

// ---------- which passwords are refused ----------

/** What many people build a password from, in small letters without accents. "p@ssw0rd" is read as "password". */
const WORDS = ('password passwort passwd passw parola parol contrasena motdepasse matkhau admin administrator login signin letmein welcome hello access secret master '
  + 'changeme default temp test demo guest root user owner manager company business website server internet computer samsung google facebook linkedin youtube '
  + 'qwerty azerty iloveyou loveyou ilove love forever baby angel princess sunshine monkey dragon shadow tiger flower football baseball soccer basketball hockey superman '
  + 'batman spiderman pokemon minecraft starwars jesus freedom whatever nothing trustno michael jordan jessica daniel ashley charlie thomas robert george andrew matthew '
  + 'spring summer autumn winter monday friday sunday january december birthday christmas happy lucky money number family mother father '
  + 'anhyeuem emyeuanh yeuem yeuanh toiyeu vietnam saigon hanoi danang giadinh hanhphuc connguoi khongbiet khongco nguyen keelzen').split(' ');
/** Keys that lie side by side, by row and by column, and the alphabet. */
const ROWS = ['qwertyuiop[]', 'asdfghjkl;', 'zxcvbnm,./', '1234567890', 'abcdefghijklmnopqrstuvwxyz', '1qaz2wsx3edc4rfv5tgb6yhn7ujm', 'qazwsxedcrfvtgbyhnujmikolp', '1q2w3e4r5t6y7u8i9o0p', 'q1w2e3r4t5y6u7i8o9p0', 'qweasdzxc', 'zaq1xsw2cde3vfr4', 'zaqxswcdevfr'];
const RUNS = [...ROWS, ...ROWS.map((r) => [...r].reverse().join(''))];
const LEET: Record<string, string> = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };
/** A password that is made in fewer steps than this is refused; twelve random characters are twelve steps. */
const MIN_STEPS = 6;

const bare = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();

/** In how many steps a password is made, when a common word, a row of keys, a number and something said again are one step each. */
function steps(password: string, own: string[]): number {
  const s = bare(password), read = s.replace(/[013457@$!]/g, (c) => LEET[c]!);
  const words = [...WORDS, ...own];
  let n = 0;
  for (let i = 0; i < s.length; n++) {
    const rest = s.slice(i);
    let len = Math.max(1, /^\d+/.exec(rest)?.[0].length ?? 0, /^(.)\1+/.exec(rest)?.[0].length ?? 0);
    for (const w of words) if (w.length > len && (rest.startsWith(w) || read.startsWith(w, i))) len = w.length;
    for (const run of RUNS) {
      const at = rest.length < 3 ? -1 : run.indexOf(rest.slice(0, 3));
      if (at < 0) continue;
      let k = 3;
      while (at + k < run.length && rest[k] === run[at + k]) k++;
      len = Math.max(len, k);
    }
    // Said again: the longest beginning of the rest that stands there already.
    for (let k = Math.min(i, rest.length); k > len; k--) if (s.slice(0, i).includes(rest.slice(0, k))) len = k;
    i += len;
  }
  return n;
}

export type PasswordProblem = 'password_short' | 'password_long' | 'password_common';

/** Why a password is refused; undefined: it is good. `own`: name, email and website of the person, the first things somebody else tries. */
export function passwordProblem(password: string, own: (string | undefined)[] = []): PasswordProblem | undefined {
  const text = plain(password);
  if ([...text.trim()].length < MIN_PASSWORD) return 'password_short';
  if (text.length > MAX_PASSWORD) return 'password_long';
  const parts = own.flatMap((x) => bare(x ?? '').split(/[^\p{L}\p{N}]+/u)).filter((x) => x.length > 2);
  return COMMON_PASSWORDS.has(sha256Hex(text.toLowerCase()).slice(0, 8)) || steps(text, parts) < MIN_STEPS ? 'password_common' : undefined;
}
