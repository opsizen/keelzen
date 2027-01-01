// The same as upgrade-releases.test.ts, on Node.
import { afterEach, describe, it } from 'vitest';
import { releases } from './releases.js';
import { clean, newDataThereAndBack, RUN, thereAndBack } from './there-and-back.js';

afterEach(clean);

const tags = await releases();

describe.each(tags)('data of %s', (tag) => {
  it('goes up and back on Node', async () => thereAndBack(await RUN.Node(tag)));
  it('and back with all that is new today, on Node', async () => newDataThereAndBack(await RUN.Node(tag), false, tag));
});
