// The Media screen with videos: what may be chosen, what stands for a video in the grid, and the tag to copy.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import Media, { videoTag } from '../src/screens/Media';
import type { MediaItem } from '../src/screens/shared';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';

afterEach(cleanup);

const file = (path: string, mime: string): MediaItem => ({ path, mime, size: 2_400_000, width: 1280, height: 720, sha: 'a'.repeat(64), createdAt: '2026-01-01T00:00:00Z', src: '/media/' + path });
const MEDIA = [file('hero.webm', 'video/webm'), file('hero.mp4', 'video/mp4'), file('hero.webp', 'image/webp'), file('menu.pdf', 'application/pdf')];

function open(media = MEDIA) {
  const site: SiteState = { slug: 'salon', info: { slug: 'salon', settings: { name: 'Salon', locales: ['en'], defaultLocale: 'en', timezone: 'UTC' }, domains: [], published: 1 }, error: undefined, reload: () => {}, renew: async () => {}, epoch: 0, locale: 'en', setLocale: () => {}, call: async (): Promise<any> => ({ total: media.length, media }) };
  const session = makeSession({ id: 't', name: 'n', scopes: ['content'], site: 'salon' }, [{ name: 'media.upload', title: '', scope: 'content', write: true }], () => {});
  return render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Media /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>).container;
}

describe('videos in Media', () => {
  it('can be chosen for an upload, and show their first picture without a sound or a control', async () => {
    const page = open();
    const card = await screen.findByRole('button', { name: 'hero.webm' });
    expect(page.querySelector('input[type=file]')!.getAttribute('accept')).toBe('image/*,video/mp4,video/webm,application/pdf');
    const video = card.querySelector('video')!;
    expect(video.getAttribute('src')).toMatch(/^\/media\/hero\.webm\?v=a{16}.*#t=0\.1$/);
    expect([video.muted, video.controls, video.preload]).toEqual([true, false, 'metadata']);
    expect(screen.getByRole('button', { name: 'menu.pdf' }).querySelector('video')).toBeNull();
  });

  it('play in the dialog, which has the tag with the files of the same name', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'hero.mp4' }));
    expect((screen.getByLabelText('hero.mp4', { selector: 'video' }) as HTMLVideoElement).controls).toBe(true);
    expect(screen.getByText('<kz-video webm="/media/hero.webm" mp4="/media/hero.mp4" poster="/media/hero.webp" alt=""></kz-video>')).toBeTruthy();
  });

  it('without a picture beside it the tag shows that one is needed', () => {
    expect(videoTag(MEDIA[1]!, [MEDIA[1]!, MEDIA[3]!], 'A walk')).toBe('<kz-video mp4="/media/hero.mp4" poster="/media/….webp" alt="A walk"></kz-video>');
  });
});
