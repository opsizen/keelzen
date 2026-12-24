// How passwords are stored and which ones are refused, with the real work of hashing.
import { describe, expect, it, vi } from 'vitest';
import { quickest } from './helpers.js';
import { checkPassword, hashPassword, outdated, passwordProblem } from '../src/core/password.js';

describe('a stored password', () => {
  it('is a salted hash with its kind beside it, 600,000 iterations in calls that Cloudflare takes', async () => {
    const calls = vi.spyOn(crypto.subtle, 'deriveBits');
    const [a, b] = [await hashPassword('three red bicycles under water'), await hashPassword('three red bicycles under water')];
    const sizes = calls.mock.calls.slice(0, 6).map(([how]) => (how as Pbkdf2Params).iterations);
    calls.mockRestore();
    expect(sizes).toEqual(Array(6).fill(100_000));
    expect(a).toMatch(/^pbkdf2-sha256\$6x100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
    expect(a).not.toBe(b);
    expect(await checkPassword('three red bicycles under water', a)).toBe(true);
    expect(await checkPassword('three red bicycles under wate', a)).toBe(false);
    expect(outdated(a)).toBe(false);
  });

  it('stays the same number on every machine, so a database moves between Node and Workers', async () => {
    // Made with Python: hashlib.pbkdf2_hmac('sha256', password, salt, 1000), three times, each on the result before.
    const stored = 'pbkdf2-sha256$3x1000$000102030405060708090a0b0c0d0e0f$3c44281072541c8c23875a61378760df698c9a0bbd8750e05e1fd285e213f66e';
    expect(await checkPassword('Mật khẩu của Ann', stored)).toBe(true);
    // The same letters as another keyboard sends them.
    expect(await checkPassword('Mật khẩu của Ann'.normalize('NFD'), stored)).toBe(true);
    expect(outdated(stored)).toBe(true);
  });

  it('is counted in the form that is stored, the same when it is chosen and when somebody signs in, and never cut', async () => {
    const long = 'one ' + 'e\u0301'.repeat(100) + ' and two'; // 212 characters as typed, 112 as stored
    expect(passwordProblem(long)).toBeUndefined();
    const stored = await hashPassword(long);
    expect(await checkPassword(long, stored)).toBe(true);
    expect(await checkPassword(long.slice(0, 200), stored)).toBe(false);
    const tooLong = 'three red bicycles ' + 'x y '.repeat(50);
    expect(passwordProblem(tooLong)).toBe('password_long');
    expect(await checkPassword(tooLong, await hashPassword(tooLong.slice(0, 200)))).toBe(false);
  });

  it('fits nothing when there is none, or when it is damaged', async () => {
    for (const stored of [null, undefined, '', 'x', 'pbkdf2-sha256$6x100000$00$00', `pbkdf2-sha256$6x100000$${'0'.repeat(32)}$`]) expect(await checkPassword('', stored), String(stored)).toBe(false);
  });
});

describe('a new password', () => {
  it.each(['three red bicycles', 'correct horse battery staple', 'con mèo trắng leo cây cau', 'blue lamp 42 river', 'X7#kq9!mZp2$', '東京の青い自転車と古い時計'])('may be "%s"', (p) => {
    expect(passwordProblem(p, ['Ann Miller', 'ann@example.com', 'Rose Nails'])).toBeUndefined();
  });
  it.each([
    ['elevenchars', 'password_short'], ['            ', 'password_short'], ['a'.repeat(201), 'password_long'],
    ['password1234', 'password_common'], ['P@ssw0rd2024!', 'password_common'], ['qwertyuiop12', 'password_common'], ['123456789012', 'password_common'], ['aaaaaaaaaaaa', 'password_common'],
    ['abcabcabcabcabc', 'password_common'], ['matkhau123456', 'password_common'], ['anhyeuem1234', 'password_common'], ['Rose Nails 2026', 'password_common'], ['Ann.Miller1990', 'password_common'], ['ann@example.com', 'password_common'],
  ])('may not be "%s"', (p, why) => {
    expect(passwordProblem(p, ['Ann Miller', 'ann@example.com', 'Rose Nails'])).toBe(why);
  });
  it('is looked at quickly, however long it is', async () => {
    const long = ['ab'.repeat(100), 'password'.repeat(25), 'x1'.repeat(100), 'ß'.repeat(200)];
    expect(await quickest(() => { for (const p of long) passwordProblem(p, ['ab ab ab '.repeat(20)]); })).toBeLessThan(500);
  });
});
