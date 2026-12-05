import { assert, describe, it } from '@effect/vitest'
import * as Arr from 'effect/Array'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as Jwt from 'effect/jose/Jwt'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as P from 'effect/Predicate'
import * as Redacted from 'effect/Redacted'
import * as Ref from 'effect/Ref'
import * as TestClock from 'effect/testing/TestClock'

import { CalendarDate, IanaTimezone, calendarDateStartUtc } from '#shared'
import type { CalendarEvent } from '#shared'

import { CalendarFeedLive } from '../src/calendar/http.js'
import { CalendarConfig, CalendarConfigLive, CalendarFeed } from '../src/calendar/services.js'
import { FrameTimezone } from '../src/settings.js'
import {
  accessToken,
  calendarId,
  eventsPath,
  googleResponse,
  makeServiceAccount,
  tokenUri,
} from './fixtures/google-calendar.js'
import { makeRecordingHttpClient } from './integration-http.js'

const timezone = IanaTimezone.make('America/New_York')

const windowOf = (from: string, to: string) => ({
  start: calendarDateStartUtc(CalendarDate.make(from), timezone),
  end: calendarDateStartUtc(CalendarDate.make(to), timezone),
})

const range = windowOf('2026-11-01', '2026-11-22')

const summary = (event: CalendarEvent) =>
  P.isTagged(event, 'TimedEvent')
    ? `${event.title} ${DateTime.formatIso(event.start)} ${event.color ?? '-'}`
    : `${event.title} ${event.startDate}..${event.endDate} ${event.color ?? '-'}`

const makeFeed = Effect.fn('test.makeFeed')(function* (
  respond: (url: URL) => ReturnType<Parameters<typeof makeRecordingHttpClient>[0]> = googleResponse,
  calendarColor: Option.Option<string> = Option.none()
) {
  const serviceAccount = yield* makeServiceAccount
  const fake = yield* makeRecordingHttpClient((_method, url) => respond(url))

  const feed = yield* CalendarFeed.pipe(
    Effect.provide(
      CalendarFeedLive.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(CalendarConfig, { calendarId, serviceAccount, calendarColor }),
            Layer.succeed(FrameTimezone, { timezone }),
            fake.layer
          )
        )
      )
    )
  )

  return { feed, requests: fake.requests }
})

const isEvents = (url: string) => new URL(url).pathname === eventsPath

describe('CalendarFeedLive', () => {
  it.effect('maps timed and all-day events in start order and drops cancelled instances', () =>
    Effect.gen(function* () {
      const { feed } = yield* makeFeed()

      const events = yield* feed.occurrences(range)

      assert.deepStrictEqual(Arr.map(events, summary), [
        'Swim lesson 2026-11-02T22:00:00.000Z #8e24aa',
        'School call 2026-11-03T15:00:00.000Z #c0ca33',
        'Grandparents visiting 2026-11-05..2026-11-08 #d50000',
        '(No title) 2026-11-06T17:00:00.000Z -',
      ])
      assert.strictEqual(events[0]?.location, 'Community pool')
      assert.strictEqual(events[0]?.description, 'Bring goggles & a towel\nLane 3\nDoor code\n• Cap\n• Snack')
      assert.strictEqual(events[1]?.description, null)
      assert.strictEqual(events[0]?.id, 'swim_20261102T220000Z')
    })
  )

  it.effect('colours each event as Google Calendar does: label, then colorId, then the calendar colour', () =>
    Effect.gen(function* () {
      const { feed } = yield* makeFeed(googleResponse, Option.some('#fa573c'))

      const colors = yield* feed.occurrences(range).pipe(Effect.map(Arr.map((event) => [event.title, event.color])))

      assert.deepStrictEqual(colors, [
        // The label supersedes the event's colorId.
        ['Swim lesson', '#8e24aa'],
        // A label from Google's extended palette, reported in upper case.
        ['School call', '#c0ca33'],
        ['Grandparents visiting', '#d50000'],
        // An unknown colorId falls back to the calendar's colour.
        ['(No title)', '#fa573c'],
      ])
    })
  )

  it.effect('signs in as the service account and asks Google for expanded events in the window', () =>
    Effect.gen(function* () {
      const { feed, requests } = yield* makeFeed()

      yield* feed.occurrences(range)

      const recorded = yield* Ref.get(requests)
      const [signIn] = recorded
      const list = Arr.findFirst(recorded, (request) => isEvents(request.url)).pipe(Option.getOrUndefined)
      assert.strictEqual(signIn?.method, 'POST')
      assert.strictEqual(signIn?.url, tokenUri)

      const form = new URLSearchParams(
        P.isTagged(signIn?.raw.body, 'Uint8Array') ? new TextDecoder().decode(signIn.raw.body.body) : ''
      )

      assert.strictEqual(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer')
      const assertion = yield* Jwt.decodeUnverified(form.get('assertion') ?? '')
      assert.strictEqual(assertion.protectedHeader.alg, 'RS256')
      assert.deepInclude(assertion.claims, {
        iss: 'frame@example-project.iam.example.test',
        scope: 'https://www.googleapis.com/auth/calendar.readonly',
        aud: tokenUri,
      })
      assert.strictEqual(Number(assertion.claims.exp) - Number(assertion.claims.iat), 3600)
      const query = new URL(list?.url ?? '').searchParams
      assert.strictEqual(query.get('singleEvents'), 'true')
      assert.strictEqual(query.get('timeMin'), DateTime.formatIso(range.start))
      assert.strictEqual(query.get('timeMax'), DateTime.formatIso(range.end))
      assert.strictEqual(list?.raw.headers.authorization, `Bearer ${accessToken}`)
    })
  )

  it.effect('reads each window once per cache window and reuses the access token', () =>
    Effect.gen(function* () {
      const { feed, requests } = yield* makeFeed()

      yield* feed.occurrences(range)
      yield* feed.occurrences(range)
      yield* feed.occurrences(windowOf('2026-11-02', '2026-11-05'))
      yield* TestClock.adjust('6 minutes')
      yield* feed.occurrences(range)

      const urls = yield* Ref.get(requests).pipe(Effect.map(Arr.map((request) => request.url)))
      assert.strictEqual(Arr.filter(urls, (url) => url === tokenUri).length, 1)
      assert.strictEqual(Arr.filter(urls, isEvents).length, 3)
    })
  )

  it.effect('serves the last good copy when a refresh times out', () =>
    Effect.gen(function* () {
      let lists = 0

      const { feed } = yield* makeFeed((url) => {
        if (url.pathname === eventsPath) {
          lists += 1

          if (lists > 1) {
            return Effect.never
          }
        }

        return googleResponse(url)
      })

      const fresh = yield* feed.occurrences(range)
      yield* TestClock.adjust('6 minutes')
      const refresh = yield* feed.occurrences(range).pipe(Effect.forkChild)
      yield* TestClock.adjust('10 seconds')
      const stale = yield* Fiber.join(refresh)

      assert.deepStrictEqual(stale, fresh)
      assert.strictEqual(lists, 2)
    })
  )

  it.effect('signs in again after Google rejects the access token', () =>
    Effect.gen(function* () {
      let lists = 0

      const { feed, requests } = yield* makeFeed((url) => {
        if (url.pathname === eventsPath) {
          lists += 1

          if (lists === 1) {
            return { status: 401, body: { error: { code: 401, message: 'Invalid Credentials' } } }
          }
        }

        return googleResponse(url)
      })

      const error = yield* Effect.flip(feed.occurrences(range))
      yield* feed.occurrences(range)

      assert.strictEqual(error.code, 'CALENDAR_HTTP_ERROR')
      const urls = yield* Ref.get(requests).pipe(Effect.map(Arr.map((request) => request.url)))
      assert.strictEqual(Arr.filter(urls, (url) => url === tokenUri).length, 2)
    })
  )

  it.effect('fails without exposing the key or token when the calendar is not shared', () =>
    Effect.gen(function* () {
      const { feed } = yield* makeFeed((url) =>
        url.pathname === eventsPath
          ? { status: 404, body: { error: { code: 404, message: `Not Found: ${accessToken}` } } }
          : googleResponse(url)
      )

      const error = yield* Effect.flip(feed.occurrences(range))

      assert.strictEqual(error.code, 'CALENDAR_HTTP_ERROR')
      assert.include(error.message, '404')
      assert.notInclude(`${error.message} ${error.fix}`, accessToken)
    })
  )
})

const configFrom = (env: Record<string, string>) =>
  CalendarConfig.pipe(
    Effect.provide(CalendarConfigLive.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env })))))
  )

describe('CalendarConfigLive', () => {
  it.effect('reads the calendar ID and service account key file', () =>
    Effect.gen(function* () {
      const config = yield* configFrom({
        GOOGLE_CALENDAR_ID: calendarId,
        GOOGLE_SERVICE_ACCOUNT_KEY:
          '{"type":"service_account","client_email":"frame@example-project.iam.example.test","private_key":"synthetic-private-key"}',
      })

      assert.strictEqual(config.calendarId, calendarId)
      assert.strictEqual(config.serviceAccount.clientEmail, 'frame@example-project.iam.example.test')
      assert.strictEqual(Redacted.value(config.serviceAccount.privateKey), 'synthetic-private-key')
      assert.strictEqual(config.serviceAccount.tokenUri, 'https://oauth2.googleapis.com/token')
    })
  )

  it.effect('reads an optional calendar colour and rejects one that is not #rrggbb', () =>
    Effect.gen(function* () {
      const env = {
        GOOGLE_CALENDAR_ID: calendarId,
        GOOGLE_SERVICE_ACCOUNT_KEY:
          '{"type":"service_account","client_email":"frame@example-project.iam.example.test","private_key":"k"}',
      }

      assert.isTrue(Option.isNone((yield* configFrom(env)).calendarColor))
      assert.deepStrictEqual(
        (yield* configFrom({ ...env, GOOGLE_CALENDAR_COLOR: ' #FA573C ' })).calendarColor,
        Option.some('#fa573c')
      )

      const error = yield* Effect.flip(configFrom({ ...env, GOOGLE_CALENDAR_COLOR: 'tomato' }))
      assert.strictEqual(error.code, 'FRAME_ENV_INVALID')
    })
  )

  it.effect('rejects a key that is not a service account key file without echoing it', () =>
    Effect.gen(function* () {
      const error = yield* Effect.flip(
        configFrom({ GOOGLE_CALENDAR_ID: calendarId, GOOGLE_SERVICE_ACCOUNT_KEY: 'not-json-secret' })
      )

      assert.strictEqual(error.code, 'FRAME_ENV_INVALID')
      assert.notInclude(`${error.message} ${error.fix}`, 'not-json-secret')
    })
  )
})
