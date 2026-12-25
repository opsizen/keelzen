// Runs before each test file.
import { configure } from '@testing-library/react';

// How long findBy… and waitFor look for something before they give up. The limit is there to end a test whose screen never comes, not
// to measure speed: the usual second is too short for a machine that is busy with other work.
configure({ asyncUtilTimeout: 20_000 });

// A newer Node has a storage of its own, which hides the one of the window and is undefined as long as nobody names a file for it. The admin means that of a
// browser. document.defaultView is not the window here: vitest leads it to the global of Node. The class of the document still knows it.
const browser = Reflect.get(Document.prototype, 'defaultView', document) as Window;
for (const name of ['localStorage', 'sessionStorage'] as const) Object.defineProperty(globalThis, name, { configurable: true, value: browser[name] });

// A preview, or the player of a film in a text, is not loaded: nothing here asks the network.
(window as any).happyDOM.settings.disableIframePageLoading = true;

// A browser tells of each new address behind the # with popstate. happy-dom does so for Back and Forward only; a link and location.hash
// bring just hashchange there, and the router does not listen to that.
let told = location.href;
window.addEventListener('popstate', () => { told = location.href; });
window.addEventListener('hashchange', () => { if (location.href !== told) window.dispatchEvent(new PopStateEvent('popstate', { state: history.state })); });
