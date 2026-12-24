import { defineConfig } from 'vitest/config';

// Many test files start servers, Workers simulators, builds or npm install, and each of those keeps several cores busy by itself. With
// a worker for nearly every core, the default, they starve each other. The time limits are there to end a test that hangs, not to
// measure speed: they leave room for a machine that is busy with other work.
export default defineConfig({
  test: { include: ['tests/**/*.test.ts'], globalSetup: ['tests/temp.mjs'], testTimeout: 600_000, hookTimeout: 600_000, pool: 'forks', maxWorkers: 2 },
});
