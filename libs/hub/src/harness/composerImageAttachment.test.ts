import { posix } from 'node:path';

import { assert, describe, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { layerNoop } from 'effect/FileSystem';
import { layer as posixPathLayer } from 'effect/Path';

import { appendUniqueComposerAttachments, composerImageAttachmentFromPath } from './composerImageAttachment.ts';
import type { ComposerImageAttachment } from './composerImageAttachment.ts';

const att = (id: string, uri?: string): ComposerImageAttachment => ({
  byteLength: 1,
  id,
  mimeType: 'image/png',
  name: `${id}.png`,
  previewDataUrl: 'data:image/png;base64,AA==',
  ...(uri === undefined ? {} : { uri }),
});

describe('appendUniqueComposerAttachments', () => {
  it('dedupes by uri, first wins', () => {
    const out = appendUniqueComposerAttachments([att('a', 'u')], [att('b', 'u'), att('c', 'v')]);
    assert.deepStrictEqual(
      out.map(a => a.id),
      ['a', 'c'],
    );
  });
  it('never dedupes uri-less attachments', () => {
    const out = appendUniqueComposerAttachments([att('a')], [att('b'), att('c')]);
    assert.strictEqual(out.length, 3);
  });
});

describe('composerImageAttachmentFromPath with a declared type', () => {
  const layers = Layer.mergeAll(layerNoop({ readFile: () => Effect.succeed(new Uint8Array([1, 2])) }), posixPathLayer);

  it.effect('reads an extensionless file declared as an allowed image', () =>
    Effect.gen(function* () {
      const path = posix.join('/tmp', 'shot');
      const attachment = yield* composerImageAttachmentFromPath(path, 'image/png');
      assert.strictEqual(attachment.mimeType, 'image/png');
      const rejected = yield* Effect.flip(composerImageAttachmentFromPath(path, 'image/svg+xml'));
      assert.strictEqual(rejected.message, 'Unsupported image file: shot');
    }).pipe(Effect.provide(layers)),
  );
});
