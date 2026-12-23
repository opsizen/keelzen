// Runs before each test file.
import { configure } from '@testing-library/react';

// How long findBy… and waitFor look for something before they give up. The limit is there to end a test whose screen never comes, not
// to measure speed: the usual second is too short for a machine that is busy with other work.
configure({ asyncUtilTimeout: 20_000 });
