// @vitest-environment happy-dom
import { afterEach, assert, describe, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'
import { vi } from 'vitest'

import { downloadTextFile } from '../src/adapter/browser-download.ts'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

describe('browser download adapter', () => {
  it.effect('creates and clicks a temporary download anchor, then cleans up', () => {
    const clicks: Array<HTMLAnchorElement> = []
    document.body.addEventListener(
      'click',
      (event) => {
        event.preventDefault()
        if (Schema.is(Schema.instanceOf(HTMLAnchorElement))(event.target)) {
          clicks.push(event.target)
        }
      },
      { once: true }
    )
    const contents = '{"version":"2.0.0"}'
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL')
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL')

    return Effect.gen(function* () {
      yield* downloadTextFile({
        contents,
        filename: 'subq-export-2026-07-01.json',
        mediaType: 'application/json',
      })

      const blob = createObjectUrl.mock.calls[0]?.[0]

      const url = createObjectUrl.mock.results[0]?.value
      assert.instanceOf(blob, Blob)
      assert.strictEqual(blob?.type, 'application/json')
      assert.strictEqual(blob?.size, contents.length)
      assert.lengthOf(clicks, 1)
      assert.strictEqual(clicks[0]?.href, url)
      assert.strictEqual(clicks[0]?.download, 'subq-export-2026-07-01.json')
      assert.isNull(document.querySelector('a'))
      assert.deepStrictEqual(revokeObjectUrl.mock.calls, [[url]])
    })
  })

  it.effect('removes the anchor and revokes the object URL when click fails', () => {
    // oxlint-disable-next-line landmines/no-test-doubles -- Happy DOM has no API to make a native anchor click throw.
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('click failed')
    })
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL')
    const revokeObjectUrl = vi.spyOn(URL, 'revokeObjectURL')

    return Effect.gen(function* () {
      const error = yield* downloadTextFile({
        contents: '{}',
        filename: 'subq-export.json',
        mediaType: 'application/json',
      }).pipe(Effect.flip)

      assert.strictEqual(error._tag, 'BrowserDownloadError')
      assert.isNull(document.querySelector('a'))
      assert.deepStrictEqual(revokeObjectUrl.mock.calls, [[createObjectUrl.mock.results[0]?.value]])
    })
  })
})
