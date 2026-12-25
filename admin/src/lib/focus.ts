// Focus and scrolling, which WebKit, the engine of Safari, ties together.

/** The element that has the focus, also inside a shadow root like that of the HTML editor. */
export function focused(): Element | null {
  let el = document.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  return el;
}

/**
 * Scrolls until nothing that stands over the page lies over `el`: at the top the bars, and in Design the preview, at the foot the bar that saves and the one of a
 * phone. They are measured, since each is as tall as its words need. What is taller than the room between them stays where it is.
 */
export function uncover(el: Element): void {
  if (el.closest('dialog')) return;
  // The bar that saves comes in with the first letter. When Save follows at once, it counts where it will stand.
  for (const bar of document.querySelectorAll('.saver')) for (const way of bar.getAnimations?.() ?? []) way.finish();
  let from = 0, to = innerHeight;
  for (let step = 0; step < 4; step++) { // behind a bar can lie another one, and some take their place only when the page scrolls
    const at = el.getBoundingClientRect(), y = scrollY;
    const over = (bars: string) => [...document.querySelectorAll(bars)].filter((x) => !x.contains(el)).map((x) => x.getBoundingClientRect()).filter((r) => r.left < at.right && r.right > at.left && r.top < at.bottom && r.bottom > at.top);
    from = Math.max(from, ...over('.bar,.write-h,.design-p').map((r) => r.bottom));
    to = Math.min(to, ...over('.saver,.dock').map((r) => r.top));
    const air = Math.min(12, (to - from - at.height) / 2);
    if (air < 0 || (at.top >= from && at.bottom <= to)) return;
    scrollBy(0, at.top < from ? at.top - from - air : at.bottom - to + air);
    if (Math.abs(el.getBoundingClientRect().top - at.top) < 1) return scrollBy(0, y - scrollY); // it stands still itself, like the tools of a text
  }
}

/**
 * Leads to the first field in `box` that a refused save marked, else to the note about what belongs to no field. It gets the focus and comes into the window
 * whole, with its message.
 */
export function toMarked(box: ParentNode | null): void {
  const mark = box?.querySelector<HTMLElement>('.has-err,[aria-invalid=true],.err') ?? box?.querySelector<HTMLElement>('.note.bad[tabindex]');
  if (!mark) return;
  (mark.querySelector<HTMLElement>('[aria-invalid=true]') ?? mark.querySelector<HTMLElement>('input,select,textarea,button') ?? mark).focus({ preventScroll: true });
  // The message last: of a long text, its end and what is wrong with it.
  for (const el of [mark, box!.querySelector('.err')]) if (el) { el.scrollIntoView({ block: 'nearest' }); uncover(el); }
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
