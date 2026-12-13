import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('static/baton-ui/package.json', () => {
  it('is not "type": "module" (breaks ADS icons inside the date picker in production builds)', () => {
    const pkg = JSON.parse(readFileSync(new URL('../static/baton-ui/package.json', import.meta.url), 'utf8')) as { type?: string };
    // With "type": "module", Vite 8 imports the CommonJS icon glyphs the Node way; the bundle shares one
    // copy of each glyph, so Atlaskit's calendar gets the exports object and React throws error #130.
    expect(pkg.type).toBeUndefined();
  });
});
