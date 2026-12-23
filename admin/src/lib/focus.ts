// Focus and scrolling, which WebKit, the engine of Safari, ties together.

/** The element that has the focus, also inside a shadow root like that of the HTML editor. */
export function focused(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/**
 * Does `act`, which gives the focus to `el`, and leaves the page where it is: when a text gets the focus, WebKit scrolls to the cursor
 * that it had before, also with `preventScroll`.
 */
export function inPlace(el: Element | null, act: () => void): void {
  const scrolled: [Element, number][] = [];
  for (let x: Element | null | undefined = el; x; x = x.parentElement ?? (x.getRootNode() as Partial<ShadowRoot>).host) scrolled.push([x, x.scrollTop]);
  act();
  for (const [x, top] of scrolled) x.scrollTop = top;
}
