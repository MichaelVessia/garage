// @vitest-environment happy-dom
import { assert, it } from '@effect/vitest'
import * as Effect from 'effect/Effect'
import { afterEach, beforeEach, vi } from 'vitest'

import { saveAndReload, watchUpdates } from '../src/updates.ts'
import { browser, interceptRequests } from './browser.ts'

let visibility: Document['visibilityState']
const requests: Array<string> = []
const responses: Array<() => Response> = []
const notify = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  // oxlint-disable-next-line landmines/no-test-doubles -- Happy DOM has no API to move a tab into the background.
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
  browser.setURL('https://beltworks.example')
  interceptRequests(({ request, window }) => {
    requests.push(request.url)
    return Promise.resolve()
      .then(() => {
        const respond = responses.shift()
        if (respond === undefined) {
          throw new Error('Unexpected version request')
        }
        return respond()
      })
      .then((response) => response.text().then((body) => new window.Response(body, { status: response.status })))
  })
})
afterEach(() => {
  interceptRequests()
  vi.restoreAllMocks()
  vi.useRealTimers()
  notify.mockClear()
  requests.length = 0
  responses.length = 0
})

it.effect('checks visible tabs, throttles tab returns and announces a different build once', () =>
  Effect.gen(function* () {
    const fetch = vi.spyOn(globalThis, 'fetch')
    responses.push(
      () => Response.json({ version: 'one' }),
      () => Response.json({ version: 'two' })
    )
    watchUpdates({ currentVersion: 'one', onUpdate: notify })
    visibility = 'hidden'
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(60_000))
    assert.equal(requests.length, 0)
    visibility = 'visible'
    document.dispatchEvent(new Event('visibilitychange'))
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(1000))
    document.dispatchEvent(new Event('visibilitychange'))
    assert.equal(requests.length, 1)
    assert.equal(requests[0], 'https://beltworks.example/version.json')
    assert.equal(fetch.mock.calls[0]?.[1]?.cache, 'no-store')
    assert.equal(notify.mock.calls.length, 0)
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(120_000))
    document.dispatchEvent(new Event('visibilitychange'))
    assert.deepEqual(notify.mock.calls, [['two']])
    assert.equal(requests.length, 2)
  })
)

it.effect('ignores offline, invalid, unsuccessful and development responses and retries', () =>
  Effect.gen(function* () {
    responses.push(
      () => {
        throw new Error('offline')
      },
      () => new Response('{'),
      () => Response.json({ version: 3 }),
      () => Response.json({ version: 'two' }, { status: 503 }),
      () => Response.json({ version: 'dev' }),
      () => Response.json({ version: 'two' })
    )
    watchUpdates({ currentVersion: 'dev', onUpdate: notify })
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(60_000))
    assert.equal(requests.length, 0)
    watchUpdates({ currentVersion: 'one', onUpdate: notify })
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(300_000))
    assert.equal(notify.mock.calls.length, 0)
    yield* Effect.promise(() => vi.advanceTimersByTimeAsync(60_000))
    assert.deepEqual(notify.mock.calls, [['two']])
  })
)

function reloadCase(outcome: 'success' | 'offline' | 'timeout') {
  it.effect('flushes before reload with cloud result ' + outcome, () =>
    Effect.gen(function* () {
      const events: Array<string> = []
      const cloud = Promise.withResolvers<void>()
      const saved = saveAndReload({
        save: () => {
          events.push('local save')
          return cloud.promise
        },
        reload: () => events.push('reload'),
      })
      yield* Effect.promise(() => vi.advanceTimersByTimeAsync(1499))
      assert.deepEqual(events, ['local save'])
      if (outcome === 'success') {
        cloud.resolve()
      } else if (outcome === 'offline') {
        cloud.reject(new Error('offline'))
      } else {
        yield* Effect.promise(() => vi.advanceTimersByTimeAsync(1))
      }
      yield* Effect.promise(() => saved)
      assert.deepEqual(events, ['local save', 'reload'])
    })
  )
}

reloadCase('success')
reloadCase('offline')
reloadCase('timeout')
