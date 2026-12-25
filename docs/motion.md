# Video and motion

A page of Keelzen can show videos and move while people scroll, with nothing but tags and attributes in its HTML: no script of your own, no
library. The defaults are short, small and calm, so most pages need no numbers at all.

Motion explains something or rewards a look. Let one thing move per screen, and leave the rest alone.

## A silent loop

```html
<kz-video webm="/media/hero.webm" mp4="/media/hero.mp4" poster="/media/hero.jpg" width="1280" height="720" alt="Our workshop at work"></kz-video>
```

Visitors see the poster at once. After the page has loaded, and when its place comes near the screen, the video starts without sound,
and it rests while it is off the screen. A round button stops it, also with the keyboard. With reduced motion, Save-Data or without
JavaScript no video is loaded: the poster stays.

- `poster` is what people see first, and what some see only, so choose a picture that works alone. `validate` asks for it.
- Give both files if you can. The browser takes the first one it can play; one alone works too.
- `mobile-webm`, `mobile-mp4` and `mobile-poster` are for windows up to 767 pixels: a tall cut looks better there and is smaller.
  A phone takes the size of `mobile-poster` that fills the window; when the video is narrower there, say so with `mobile-sizes="50vw"`.
- `width` and `height` keep the place. Without them the size of the poster counts.
- `alt` says what is seen; `alt=""` for decoration.
- Words between the tags are for the way back: a release before 1.0.3 does not know `<kz-video>` and shows only what stands between its tags. From
  1.0.3 on nobody sees them, because the poster and the video take the place.

```html
<kz-video mp4="/media/hero.mp4" poster="/media/hero.jpg" alt="Our workshop at work"><p>Brakes, tires and inspections, done by noon.</p></kz-video>
```

As the ground of the first section, with the words on top:

```html
<section class="kz-section kz-hero cover">
  <div class="kz-cover-bg"><kz-video webm="/media/hero.webm" mp4="/media/hero.mp4" poster="/media/hero.jpg" mobile-mp4="/media/hero-phone.mp4" mobile-poster="/media/hero-phone.jpg" alt=""></kz-video></div>
  <div class="kz-container kz-stack"><h1>Brakes done by noon</h1></div>
</section>
```

### Make a small loop

Five to ten seconds, no sound, 1 to 3 MB. `validate` warns about more than 4 MB in the first section. [ffmpeg](https://ffmpeg.org/) makes all of it:

```sh
ffmpeg -i film.mov -t 8 -an -vf "scale=1280:-2,fps=25" -c:v libx264 -crf 28 -preset slow -pix_fmt yuv420p -movflags +faststart hero.mp4
ffmpeg -i film.mov -t 8 -an -vf "scale=1280:-2,fps=25" -c:v libvpx-vp9 -crf 40 -b:v 0 hero.webm
ffmpeg -i hero.mp4 -frames:v 1 -q:v 3 hero.jpg
ffmpeg -i film.mov -t 8 -an -vf "crop=ih*9/16:ih,scale=540:-2,fps=25" -c:v libx264 -crf 28 -preset slow -pix_fmt yuv420p -movflags +faststart hero-phone.mp4
```

A higher number after `-crf` makes the file smaller. Upload the files on the screen **Pictures & files**, where they can be played and the
finished tag copied (**HTML for a page**), or with `media.upload` and `media.uploadChunk`: MP4 (H.264) and WebM, up to 15 MB. Longer films
belong on a video service.

## A video that people start

```html
<kz-video mp4="/media/tour.mp4" poster="/media/tour.jpg" controls title="A tour of the workshop"></kz-video>
```

With `controls` it is a player with sound. It loads nothing but its poster before somebody presses play. Without a poster it shows the first
moment of the film and its length, for which each visitor loads a part of the file. With a `title` search engines learn about it
(`VideoObject`).

## Parts that come in

```html
<h2 data-kz-in="up">What we do</h2>
<div class="kz-grid cols-3" data-kz-in-children="up"> … cards … </div>
```

An element with `data-kz-in` comes in once, when it is scrolled into view. `data-kz-in-children` does it for each child, one after the
other; that works for `<kz-slot name="list" …>` inside it too.

| Value | What people see |
|---|---|
| `up` | rises a little into its place; the one to take when in doubt |
| `down`, `left`, `right` | moves in that direction into its place |
| `fade` | only appears; for long texts and wide pictures |
| `scale` | grows from 95 % |
| `blur` | becomes sharp; for one big line, not for many |
| `draw` | the lines of an `<svg>` are drawn; for a mark or a simple drawing |

- `data-kz-delay="200"` waits so many milliseconds (at most 5000).
- In the first section things come in as the page opens. Speed tests count the biggest text there as shown when it has arrived, 0.6 seconds
  later. When the first view is only words, leave the `<h1>` still and let the rest come in.
- The movement of the whole site is in the design tokens, and on the screen **Design** under **Movement**: `tokens.update
  {"patch":{"motion":{"duration":600,"distance":20,"stagger":70,"ease":"ease-out"}}}`. The stylesheet of the site can use them as
  `var(--kz-motion-duration)`, `-distance`, `-stagger` and `-ease`.

## What follows the scroll

```html
<div class="kz-media ratio-16x9"><img src="/media/street.jpg" alt="The street" data-kz-scroll="parallax"></div>
```

| Value | What people see |
|---|---|
| `parallax` | a picture in a `kz-media` hangs back a little behind the page; a free element runs a little ahead |
| `fade-out` | fades while it leaves at the top |
| `scale` | grows from 90 % to its size while it comes up |
| `progress` | nothing by itself: `--kz-p` goes from 0 to 1 while the element crosses the screen, for the site's stylesheet |

A line that fills up, with `progress`:

```html
<div class="road" data-kz-scroll="progress"><i></i></div>
```
```css
.road i{display:block;height:4px;background:var(--kz-accent);transform-origin:0 0;scale:var(--kz-p,1) 1}
```

Where nothing moves `--kz-p` is 1. Draw the finished state for 1, and write `var(--kz-p,1)`.

## A scene that stays while its steps change

```html
<div data-kz-pin>
  <div class="kz-container kz-split">
    <svg class="ring" viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="80" pathLength="100"/></svg>
    <ol>
      <li data-kz-step><h3>Order</h3><p>You tell us what the car does.</p></li>
      <li data-kz-step><h3>Work</h3><p>We send the price before we start.</p></li>
      <li data-kz-step><h3>Report</h3><p>You see what we changed.</p></li>
    </ol>
  </div>
</div>
```
```css
.ring circle{fill:none;stroke:currentColor;stroke-width:6;stroke-dasharray:100;stroke-dashoffset:calc(100px - 100px*var(--kz-p,1));rotate:-90deg;transform-origin:center}
```

Write a length that is calculated with its unit, `100px - 100px*…`: without it Firefox draws the whole ring at once.

The one child of `data-kz-pin` stays on the screen while the steps take turns in one place. `--kz-p` runs from 0 to 1 over the scene, and
the step that is open has the class `kz-active`. Inside a step `--kz-step-p` runs from 0 to 1 while that step has its turn: 0 in the steps
that are still to come, 1 in those that are over. The steps are children of one element. Three to five are enough: each takes two thirds of
a screen of scrolling (`--kz-step:50svh` in your class on the `data-kz-pin` element changes that).

A bar in each step that fills up while it is read:

```html
<li data-kz-step><h3>Order</h3><p>You tell us what the car does.</p><i class="bar"></i></li>
```
```css
.bar{display:block;height:4px;background:var(--kz-accent);transform-origin:0 0;scale:var(--kz-step-p,1) 1}
```

A step fades in during the first tenth of its turn and out during the last one, so what is to be seen from the start has to happen between 0.1
and 0.9. Where the steps do not take turns `--kz-step-p` is 1 in all of them: draw the finished state for 1 here too.

With reduced motion, without JavaScript, on paper, in a very low window, or when a step does not fit on the screen, the steps stand one
below the other like any list. Check a phone too: what stays has to fit there.

CSS of your own that is only right while the scene stays, like parts that lie on top of each other, takes the same condition:

```css
@media screen and (min-height:30rem) and (scripting:enabled) and (prefers-reduced-motion:no-preference){
  [data-kz-pin]:not(.kz-flow) .my-part{position:absolute}
}
```

## From page to page

**Settings** → **Pages** → *Fade from one page to the next*, or `site.update {"patch":{"pageTransitions":true}}`. Off by default. Browsers
that cannot do it change pages as before.

## What Keelzen takes care of

- With reduced motion, without JavaScript and in print everything is there at once. If the script does not arrive, the page shows
  everything after three seconds.
- A link to a place further down (`#prices`) finds the content there, not an empty area.
- Nothing pushes the page around: the layout shift of all this is 0.
- It costs little: the CSS is on the page only when an attribute is, and the script of the platform stays under 5 KB.

## Good to know

- One element takes either `data-kz-in` or `data-kz-scroll`. For both, put one on an element around it.
- A loop as the ground of a section stands in `kz-cover-bg`: there its button is in front of the words. In a box of your own with `z-index`,
  `mask` or `opacity` the button stays behind them, and nobody can stop the film.
- An `animation` of your own on the same element replaces the one of Keelzen. Put it on an element inside.
- A box of your own around `data-kz-scroll` or `data-kz-pin` that cuts its content needs `overflow:clip`. With `overflow:hidden` the browser follows
  the scrolling of that box, which never moves.
- A picture of the whole page taken by a program shows waiting parts as empty. Take it with reduced motion
  (`page.emulateMedia({ reducedMotion: 'reduce' })` in Playwright), or scroll first.
- In the first second of a page move only `opacity` and `transform`. A glow, a gradient or a `mask` that moves has to be prepared by the
  graphics card of a phone first and can cost the page up to a second (in our measurement a performance score of 79 instead of 98), so make
  light a small picture that fades and grows.
- `validate` names wrong values, missing files and scenes that cannot work.
