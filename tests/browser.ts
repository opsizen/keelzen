// For tests that need a real browser and a real server: Chromium when this machine has one (npx playwright-core install chromium), and for what
// Safari does in a way of its own WebKit, its engine (npx playwright-core install webkit).
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import type { Browser, BrowserContextOptions, Page } from 'playwright-core';
import type { Env } from './helpers.js';

const { findChrome } = await import(new URL('../scripts/smoke.mjs', import.meta.url).href) as { findChrome: () => string | undefined };
export const chrome = findChrome();
export const launch = async (): Promise<Browser> => (await import('playwright-core')).chromium.launch({
  // The tests are about the page: the video decoder of the graphics card fails on some machines without a screen.
  executablePath: chrome, args: ['--disable-accelerated-video-decode'],
});

const { webkit } = await import('playwright-core');
/** How to start each browser; undefined: this machine does not have it. */
export const engines: [name: string, start: (() => Promise<Browser>) | undefined][] = [
  ['Chromium', chrome ? launch : undefined],
  ['WebKit', fs.existsSync(webkit.executablePath()) ? () => webkit.launch() : undefined],
];

/** The app of `env` on a port of its own: video needs real answers with parts of a file, which page.route does not give. */
export async function listen(env: Env): Promise<{ url: string; stop: () => Promise<void> }> {
  const server = serve({ fetch: env.app.fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise<void>((resolve) => { server.once('listening', resolve); });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: () => new Promise((resolve) => { server.close(() => resolve()); (server as any).closeAllConnections?.(); }),
  };
}

/** A page of its own with these options; `fn` gets it before it goes anywhere. */
export async function inPage<T>(browser: Browser, options: BrowserContextOptions, fn: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  try { return await fn(page); } finally { await context.close(); }
}
