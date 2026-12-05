// @vitest-environment happy-dom
// @effect-diagnostics asyncFunction:off -- Vitest advances the browser clock through its Promise API.
import { afterEach, assert, beforeEach, it, vi } from 'vitest'

import { watchUpdates } from '../src/updates.ts'
import { interceptRequests } from './browser.ts'

let visibility: Document['visibilityState']
const requests: Array<string> = []
const responses: Array<() => Response> = []
const notify = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  visibility = 'visible'
  // oxlint-disable-next-line landmines/no-test-doubles -- Happy DOM has no API to move a tab into the background.
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility)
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

it('checks visible tabs, throttles tab returns and announces a different build once', async () => {
  const fetch = vi.spyOn(globalThis, 'fetch')
  responses.push(
    () => Response.json({ version: 'one' }),
    () => Response.json({ version: 'two' })
  )
  watchUpdates({ currentVersion: 'one', onUpdate: notify })
  visibility = 'hidden'
  await vi.advanceTimersByTimeAsync(60_000)
  assert.equal(requests.length, 0)
  visibility = 'visible'
  document.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(1000)
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(requests.length, 1)
  assert.equal(requests[0], 'http://localhost:3000/version.json')
  assert.equal(fetch.mock.calls[0]?.[1]?.cache, 'no-store')
  assert.equal(notify.mock.calls.length, 0)
  await vi.advanceTimersByTimeAsync(120_000)
  document.dispatchEvent(new Event('visibilitychange'))
  assert.deepEqual(notify.mock.calls, [['two']])
  assert.equal(requests.length, 2)
})

it('ignores offline, invalid, unsuccessful and development responses and retries', async () => {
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
  await vi.advanceTimersByTimeAsync(60_000)
  assert.equal(requests.length, 0)
  watchUpdates({ currentVersion: 'one', onUpdate: notify })
  await vi.advanceTimersByTimeAsync(300_000)
  assert.equal(notify.mock.calls.length, 0)
  await vi.advanceTimersByTimeAsync(60_000)
  assert.deepEqual(notify.mock.calls, [['two']])
})
