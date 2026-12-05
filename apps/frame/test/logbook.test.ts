import { assert, describe, it } from '@effect/vitest'
import * as Arr from 'effect/Array'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as Deferred from 'effect/Deferred'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Layer from 'effect/Layer'
import * as Predicate from 'effect/Predicate'
import * as Ref from 'effect/Ref'
import * as Schema from 'effect/Schema'
import * as TestClock from 'effect/testing/TestClock'

import { CalendarDate } from '#shared'

import { LogbookFeed } from '../src/logbook/services.js'
import { LogbookTimeout } from '../src/upstream-timeouts.js'
import { makeRecordingHttpClient } from './integration-http.js'

const env = {
  LOGBOOK_URL: 'https://logbook.example.test/',
  LOGBOOK_ACCESS_CLIENT_ID: 'fixture-client-id',
  LOGBOOK_ACCESS_CLIENT_SECRET: 'fixture-client-secret',
}

const maintenance = {
  assetId: 'bicycle',
  assetName: 'Bicycle',
  category: 'transport',
  scheduleId: 'tune-up',
  title: 'Tune-up',
}

const report = {
  generatedOn: CalendarDate.make('2026-11-25'),
  overdue: [{ ...maintenance, nextDueMeter: 250, currentMeter: 260, meterUnit: 'miles' }],
  dueSoon: [{ ...maintenance, scheduleId: 'chain', title: 'Check chain', nextDueOn: CalendarDate.make('2026-12-01') }],
  pendingRepairs: [{ assetId: 'washer', assetName: 'Washer', workId: 'hose', title: 'Replace hose' }],
  warrantiesExpiring: [
    {
      assetId: 'washer',
      assetName: 'Washer',
      warrantyId: 'parts',
      label: 'Parts warranty',
      expiresOn: CalendarDate.make('2026-12-15'),
      daysRemaining: 20,
    },
  ],
}

const frameReport = { ...report, assetOrigin: 'https://logbook.example.test' }

const completion = { assetId: maintenance.assetId, scheduleId: maintenance.scheduleId, commandId: 'frame-attempt-1' }
const receipt = { reply: null, stream: 'Asset/bicycle', version: 12 }

const makeFeed = Effect.fnUntraced(function* (
  config: Record<string, string>,
  respond: Parameters<typeof makeRecordingHttpClient>[0],
  timeout?: Duration.Duration
) {
  const { layer, requests } = yield* makeRecordingHttpClient(respond)
  const feed = yield* LogbookFeed.pipe(
    Effect.provide(
      LogbookFeed.layer.pipe(
        Layer.provide(layer),
        Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: config }))),
        Layer.provide(timeout === undefined ? Layer.empty : Layer.succeed(LogbookTimeout, timeout))
      )
    )
  )

  return { feed, requests }
})

describe('LogbookFeed', () => {
  it.effect(
    'fails a cold due read at the configured timeout and serves the last good report after a refresh timeout',
    () =>
      Effect.gen(function* () {
        const reachable = yield* Ref.make(false)
        const { feed, requests } = yield* makeFeed(
          env,
          () =>
            Ref.get(reachable).pipe(
              Effect.flatMap((online) => (online ? Effect.succeed({ status: 200, body: report }) : Effect.never))
            ),
          Duration.seconds(2)
        )

        const finished = yield* Deferred.make<void>()
        const cold = yield* feed.due.pipe(
          Effect.flip,
          Effect.ensuring(Deferred.succeed(finished, undefined)),
          Effect.forkChild
        )
        yield* TestClock.adjust('1 second')
        const timedOut = yield* Deferred.isDone(finished)
        assert.isFalse(timedOut)
        yield* TestClock.adjust('1 second')
        const error = yield* Fiber.join(cold)
        assert.strictEqual(error._tag, 'LogbookError')
        assert.strictEqual(error.code, 'LOGBOOK_UNREACHABLE')

        yield* Ref.set(reachable, true)
        const fresh = yield* feed.due
        assert.deepStrictEqual(fresh, frameReport)

        yield* TestClock.adjust('1 hour')
        yield* Ref.set(reachable, false)
        const refresh = yield* feed.due.pipe(Effect.forkChild)
        yield* TestClock.adjust('2 seconds')
        const stale = yield* Fiber.join(refresh)
        assert.deepStrictEqual(stale, frameReport)
        const recorded = yield* Ref.get(requests)
        assert.lengthOf(recorded, 3)
      })
  )

  it.effect('applies the configured timeout per completion request without falling back to cache', () =>
    Effect.gen(function* () {
      const { feed, requests } = yield* makeFeed(
        env,
        (method, url) => {
          if (method === 'POST') {
            return Effect.succeed({ status: 200, body: receipt }).pipe(Effect.delay('1 second'))
          }
          return url.pathname === '/frame/due' ? { status: 200, body: report } : Effect.never
        },
        Duration.seconds(2)
      )
      const fresh = yield* feed.due
      assert.deepStrictEqual(fresh, frameReport)

      const finished = yield* Deferred.make<void>()
      const write = yield* feed
        .complete(completion)
        .pipe(Effect.flip, Effect.ensuring(Deferred.succeed(finished, undefined)), Effect.forkChild)
      yield* TestClock.adjust('2 seconds')
      const done = yield* Deferred.isDone(finished)
      assert.isFalse(done)
      yield* TestClock.adjust('1 second')
      const error = yield* Fiber.join(write)
      assert.strictEqual(error._tag, 'LogbookError')
      assert.strictEqual(error.code, 'LOGBOOK_UNREACHABLE')
      const recorded = yield* Ref.get(requests)
      assert.deepStrictEqual(
        Arr.map(recorded, ({ method, url }) => `${method} ${new URL(url).pathname}`),
        ['GET /frame/due', 'POST /v1/CompleteTask', 'GET /v1/HomeCatalog/home']
      )
    })
  )

  it.effect('returns an empty report without a request when the URL is unset', () =>
    Effect.gen(function* () {
      const { feed, requests } = yield* makeFeed({}, () => ({ status: 500 }))

      const report = yield* feed.due
      assert.deepStrictEqual(report, {
        generatedOn: '',
        overdue: [],
        dueSoon: [],
        warrantiesExpiring: [],
        pendingRepairs: [],
      })
      const recorded = yield* Ref.get(requests)
      assert.lengthOf(recorded, 0)
    })
  )

  it.effect('sends the Access headers and decodes the due report', () =>
    Effect.gen(function* () {
      const { feed, requests } = yield* makeFeed(env, () => ({ status: 200, body: report }))

      const due = yield* feed.due
      assert.deepStrictEqual(due, frameReport)

      const recorded = yield* Ref.get(requests)
      assert.lengthOf(recorded, 1)
      const [request] = recorded
      assert.strictEqual(request?.method, 'GET')
      assert.strictEqual(request?.url, 'https://logbook.example.test/frame/due')
      assert.strictEqual(request?.raw.headers.accept, 'application/json')
      assert.strictEqual(request?.raw.headers['cf-access-client-id'], env.LOGBOOK_ACCESS_CLIENT_ID)
      assert.strictEqual(request?.raw.headers['cf-access-client-secret'], env.LOGBOOK_ACCESS_CLIENT_SECRET)
    })
  )

  it.effect('caches successful requests for one hour and serves stale data until a refresh succeeds', () =>
    Effect.gen(function* () {
      const next = { ...report, overdue: [] }
      let attempts = 0
      const { feed, requests } = yield* makeFeed({ LOGBOOK_URL: env.LOGBOOK_URL }, () => {
        attempts += 1
        if (attempts === 2) {
          return { status: 503 }
        }

        return { status: 200, body: attempts === 1 ? report : next }
      })
      const [first, concurrent] = yield* Effect.all([feed.due, feed.due], { concurrency: 2 })
      assert.deepStrictEqual(first, frameReport)
      assert.deepStrictEqual(concurrent, frameReport)
      yield* TestClock.adjust('3599 seconds')
      const initialReport = yield* feed.due
      assert.deepStrictEqual(initialReport, frameReport)
      const cachedRequests = yield* Ref.get(requests)
      assert.lengthOf(cachedRequests, 1)
      assert.notProperty(cachedRequests[0]?.raw.headers, 'cf-access-client-id')
      assert.notProperty(cachedRequests[0]?.raw.headers, 'cf-access-client-secret')

      yield* TestClock.adjust('1 second')
      const cachedReport = yield* feed.due
      assert.deepStrictEqual(cachedReport, frameReport)
      const beforeRefresh = yield* Ref.get(requests)
      assert.lengthOf(beforeRefresh, 2)

      const nextReport = yield* feed.due
      assert.deepStrictEqual(nextReport, { ...frameReport, ...next })
      const afterRefresh = yield* Ref.get(requests)
      assert.lengthOf(afterRefresh, 3)
    })
  )

  it.effect('posts the completion, waits for its projection, and replaces the cached report', () =>
    Effect.gen(function* () {
      const next = { ...report, overdue: [] }
      let projected = false
      const { feed, requests } = yield* makeFeed(env, (method, url) => {
        if (method === 'POST') {
          return { status: 200, body: receipt }
        }
        if (url.pathname === '/v1/HomeCatalog/home') {
          projected =
            url.searchParams.get('stream') === receipt.stream &&
            url.searchParams.get('version') === String(receipt.version)
          return { status: 200, body: {} }
        }
        return { status: 200, body: projected ? next : report }
      })

      const initialReport = yield* feed.due
      assert.deepStrictEqual(initialReport, frameReport)
      const completedReport = yield* feed.complete(completion)
      assert.deepStrictEqual(completedReport, { ...frameReport, ...next })
      const updatedReport = yield* feed.due
      assert.deepStrictEqual(updatedReport, { ...frameReport, ...next })

      const recorded = yield* Ref.get(requests)
      assert.deepStrictEqual(
        Arr.map(recorded, ({ method, url }) => [method, new URL(url).pathname]),
        [
          ['GET', '/frame/due'],
          ['POST', '/v1/CompleteTask'],
          ['GET', '/v1/HomeCatalog/home'],
          ['GET', '/frame/due'],
        ]
      )
      const post = recorded[1]?.raw
      assert.strictEqual(post?.headers['cf-access-client-id'], env.LOGBOOK_ACCESS_CLIENT_ID)
      assert.strictEqual(post?.headers['cf-access-client-secret'], env.LOGBOOK_ACCESS_CLIENT_SECRET)
      assert.strictEqual(post?.headers['content-type'], 'application/json')
      const text = Predicate.isTagged(post?.body, 'Uint8Array') ? new TextDecoder().decode(post.body.body) : ''
      const body = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(text)
      assert.deepStrictEqual(body, {
        target: 'bicycle',
        commandId: 'frame-attempt-1',
        input: { scheduleId: 'tune-up', performedBy: 'diy' },
      })
    })
  )

  it.effect('maps a rejected completion without returning the upstream body', () =>
    Effect.gen(function* () {
      const { feed, requests } = yield* makeFeed(env, () => ({
        status: 403,
        body: { message: env.LOGBOOK_ACCESS_CLIENT_SECRET },
      }))

      const error = yield* Effect.flip(feed.complete(completion))

      assert.strictEqual(error.code, 'LOGBOOK_HTTP_ERROR')
      assert.notInclude(String(error), env.LOGBOOK_ACCESS_CLIENT_SECRET)
      const recorded = yield* Ref.get(requests)
      assert.lengthOf(recorded, 1)
    })
  )

  it.effect('fails completion when the refreshed report cannot be fetched', () =>
    Effect.gen(function* () {
      let submitted = false
      const { feed } = yield* makeFeed(env, (method, url) => {
        if (method === 'POST') {
          submitted = true
          return { status: 200, body: receipt }
        }
        if (url.pathname === '/v1/HomeCatalog/home') {
          return { status: 200, body: {} }
        }
        return submitted ? { status: 503 } : { status: 200, body: report }
      })

      const due = yield* feed.due
      assert.deepStrictEqual(due, frameReport)
      const error = yield* Effect.flip(feed.complete(completion))
      assert.strictEqual(error.code, 'LOGBOOK_HTTP_ERROR')
    })
  )

  it.effect('rejects an invalid report without including the upstream body in the error', () =>
    Effect.gen(function* () {
      const { feed } = yield* makeFeed(env, () => ({
        status: 200,
        body: { ...report, generatedOn: env.LOGBOOK_ACCESS_CLIENT_SECRET },
      }))

      const error = yield* Effect.flip(feed.due)

      assert.strictEqual(error.code, 'LOGBOOK_DECODE_ERROR')
      assert.notInclude(String(error), env.LOGBOOK_ACCESS_CLIENT_SECRET)
    })
  )
})
