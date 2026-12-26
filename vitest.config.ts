import { defineConfig } from 'vitest/config';

// Many test files start servers, Workers simulators, builds or npm install, and each of those keeps several cores busy by itself. With
// a worker for nearly every core, the default, they starve each other. The time limits are there to end a test that hangs, not to
// measure speed: they leave room for a machine that is busy with other work.
//
// The server starts the program that makes the sizes of pictures from its source here. The oldest Node that `engines` allows reads
// TypeScript only when it is told to, and every program that a test starts takes over the flags of its worker.
const execArgv = process.features.typescript ? [] : ['--experimental-strip-types'];

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'], globalSetup: ['tests/temp.mjs'], testTimeout: 600_000, hookTimeout: 600_000, pool: 'forks', maxWorkers: 2,
    execArgv,
    expect: { poll: { timeout: 60_000 } },
  },
});
