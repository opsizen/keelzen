import { call, type Topic } from './topic.js';

const steps = [['Order', 'You tell us what the car does.'], ['Work', 'We send the price before we start.'], ['Report', 'You see what we changed.']];
const scene = `<section class='kz-section'><div data-kz-pin><div class='kz-container kz-split'><h2>How a repair goes</h2><ol>${steps.map(([h, p]) => `<li data-kz-step><h3>${h}</h3><p>${p}</p></li>`).join('')}</ol></div></div></section>`;

export const motion: Topic = {
  id: 'motion',
  title: 'Video and motion',
  before: 'show a video, or let something move while people scroll',
  text: () => `Tags and attributes, no scripts. Motion explains something or rewards a look: one moving thing per screen, and a site that is finished
without it. The defaults are calm; change them only when the owner wants another feel.

## Video

\`<kz-video webm="/media/hero.webm" mp4="/media/hero.mp4" poster="/media/hero.jpg" width="1280" height="720" alt="…"></kz-video>\`

- A silent loop: poster first, the video after the page has loaded and near the screen, with a pause button. With reduced motion, Save-Data
  or no JavaScript people see only the poster, so it has to work alone. \`validate\` asks for it.
- As the ground of the first section: inside \`<div class="kz-cover-bg">\` of a \`kz-section kz-hero cover\`.
- Phones (up to 767 px): \`mobile-webm\`, \`mobile-mp4\`, \`mobile-poster\`, best a tall cut; \`mobile-sizes="50vw"\` when the poster is
  narrower there than the window.
- \`controls title="…"\` makes it a player with sound that loads nothing before somebody presses play; the title is for search engines.
- Files: MP4 (H.264) or WebM up to 15 MB, sent with \`media_uploadChunk\`. A loop is 5 to 10 seconds and 1 to 3 MB:
  \`ffmpeg -i in.mov -t 8 -an -vf "scale=1280:-2,fps=25" -c:v libx264 -crf 28 -preset slow -pix_fmt yuv420p -movflags +faststart hero.mp4\`;
  for WebM \`-c:v libvpx-vp9 -crf 40 -b:v 0\`; the poster: \`ffmpeg -i hero.mp4 -frames:v 1 -q:v 3 hero.jpg\`.

## Coming in

\`<h2 data-kz-in="up">\` enters once when it is scrolled into view. \`<div class="kz-grid cols-3" data-kz-in-children="up">\`: each child, one after the
other, also the entries of a list inside it.

- \`up\` (when in doubt), \`down\`, \`left\`, \`right\` (the direction it moves), \`fade\` (long texts, wide pictures), \`scale\`, \`blur\` (one big line),
  \`draw\` (the lines of an \`<svg>\`). \`data-kz-delay="200"\`: milliseconds.
- When the first view is only words, leave the \`<h1>\` still: it then counts as shown at once.
- For the whole site: \`${call('tokens_update', { patch: { motion: { duration: 600, distance: 20, stagger: 70 } } })}\` (also \`ease\`).

## Following the scroll

\`data-kz-scroll\`: \`parallax\` (an \`<img>\` in \`kz-media\` hangs back), \`fade-out\` (at the top), \`scale\` (grows to its size), \`progress\` (sets
\`--kz-p\` from 0 to 1 for your stylesheet). Without motion \`--kz-p\` is 1, so draw the finished state for 1:
\`.road i{display:block;height:4px;background:var(--kz-accent);transform-origin:0 0;scale:var(--kz-p,1) 1}\`

## A scene

The one child of \`data-kz-pin\` stays while its steps take turns; the open one has the class \`kz-active\`. \`--kz-p\` runs over the scene,
\`--kz-step-p\` inside each step over its own turn; where nothing moves both are 1:

\`${call('sections_create', { id: 'how-it-goes', page: 'home', html: scene })}\`

Three to five short steps, children of one element. Without motion, or where it does not fit, they stand one below the other.
Calculate lengths with their unit: \`stroke-dashoffset:calc(100px - 100px*var(--kz-p,1))\`. Without \`px\` Firefox ignores it.

## Between pages

\`${call('site_update', { patch: { pageTransitions: true } })}\`: a short fade from page to page. Off by default.

## Check

- One element takes \`data-kz-in\` or \`data-kz-scroll\`, not both, and no \`animation\` of its own.
- A box of yours that cuts its content around \`data-kz-scroll\` or \`data-kz-pin\` needs \`overflow:clip\`, not \`hidden\`.
- In a full-page screenshot parts further down are still waiting: take it with reduced motion, and scroll through once with motion, at 390 px too.
`,
};
