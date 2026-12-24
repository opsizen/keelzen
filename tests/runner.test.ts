// The runner of Node: background work that fails is in the log, unless the server is just stopping.
import { expect, it } from 'vitest';
import { NodeRunner } from '../src/adapters/node/runner.js';

const soon = () => new Promise<void>((done) => { setTimeout(done, 20); });

it('names the background work that failed, but not work that the stop took by surprise', async () => {
  const log: string[] = [];
  const runner = new NodeRunner((m) => log.push(m));
  let go!: () => void;
  const stopped = new Promise<void>((done) => { go = done; });
  runner.defer('broken', () => { throw new Error('no space left'); });
  runner.defer('half-done', async () => { await stopped; throw new Error('database is not open'); });
  await soon();
  expect(log).toEqual(['[keelzen] background task broken failed: no space left']);
  runner.defer('never', () => { log.push('started after the stop'); });
  runner.stopAll();
  go();
  await soon();
  expect(log).toHaveLength(1);
});
