// Assets port on Workers: the static assets binding, filled by scripts/build-platform-worker.mjs with admin/ and fonts/.
// The Worker runs before the assets (run_worker_first), so these files only go out through the app and its headers.
import type { Assets } from '../../core/ports.js';
import type { FetchBinding } from './types.js';

export class BindingAssets implements Assets {
  constructor(private readonly binding: FetchBinding) {}
  private async file(path: string): Promise<Uint8Array | null> {
    const res = await this.binding.fetch(new Request(`https://assets.invalid/${path}`));
    if (res.status !== 200) {
      await res.body?.cancel();
      return null;
    }
    return new Uint8Array(await res.arrayBuffer());
  }
  async font(file: string): Promise<Uint8Array | null> {
    return /^[a-z0-9-]+\.woff2$/.test(file) ? this.file(`fonts/${file}`) : null;
  }
  async admin(path: string): Promise<Uint8Array | null> {
    return /^[A-Za-z0-9_-][A-Za-z0-9._/-]*$/.test(path) && !path.includes('..') ? this.file(`admin/${path}`) : null;
  }
}
