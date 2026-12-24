// Runs before each test file.
import { configure } from '@testing-library/react';

// How long findBy… and waitFor look for something before they give up. The limit is there to end a test whose screen never comes, not
// to measure speed: the usual second is too short for a machine that is busy with other work.
configure({ asyncUtilTimeout: 20_000 });

// A browser tells of each new address behind the # with popstate. happy-dom does so for Back and Forward only; a link and location.hash
// bring just hashchange there, and the router does not listen to that.
let told = location.href;
window.addEventListener('popstate', () => { told = location.href; });
window.addEventListener('hashchange', () => { if (location.href !== told) window.dispatchEvent(new PopStateEvent('popstate', { state: history.state })); });
