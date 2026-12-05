import * as BunHttpPlatform from '@effect/platform-bun/BunHttpPlatform'
import * as BunServices from '@effect/platform-bun/BunServices'
import { afterAll, assert, describe, it } from '@effect/vitest'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as HttpClient from 'effect/http/HttpClient'
import type * as HttpClientRequest from 'effect/http/HttpClientRequest'
import * as HttpClientResponse from 'effect/http/HttpClientResponse'
import * as HttpRouter from 'effect/http/HttpRouter'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as P from 'effect/Predicate'
import * as Redacted from 'effect/Redacted'
import * as Result from 'effect/Result'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'
import * as TestClock from 'effect/testing/TestClock'

import { IanaTimezone, MediaAction, ShoppingItemAddition } from '#shared'

import { FrameAppLive } from '../src/app.js'
import { CalendarFeedLive } from '../src/calendar/http.js'
import { CalendarConfig } from '../src/calendar/services.js'
import { FrameHandlersLive } from '../src/handlers.js'
import { HomeAssistantApiLive } from '../src/home-assistant/http.js'
import { parseMediaSlots, parseQuickPlay } from '../src/home-assistant/media.js'
import type { MediaConfig } from '../src/home-assistant/media.js'
import { HomeAssistantApi, HomeAssistantConfig } from '../src/home-assistant/services.js'
import { ImmichFeed } from '../src/immich/services.js'
import { LogbookFeed } from '../src/logbook/services.js'
import { ReadyMediaFeed } from '../src/media-feed/services.js'
import { frameRoutes, WebAssets } from '../src/server.js'
import { FrameTimezone } from '../src/settings.js'
import { readEmbeddedWeb } from '../src/web-assets.js'
import { galleryConfig, galleryResponse, otherPhoto, photo, unlistedPhoto, video } from './fixtures/gallery.js'
import { calendarId, googleResponse, makeServiceAccount, tokenUri } from './fixtures/google-calendar.js'
import { preset, presetJson, presetMediaId, presetScript } from './fixtures/music-presets.js'

const testMedia: MediaConfig = {
  slots: Result.getOrThrow(parseMediaSlots('media_player.den_tv, media_player.receiver=power+volume+mute, zones')),
  zones: ['switch.zone_a', 'switch.zone_b'],
  allOn: Option.some('button.zones_on'),
  allOff: Option.none(),
  spotify: Option.some('media_player.music'),
  quickPlay: Result.getOrThrow(parseQuickPlay({ script: presetScript, presets: presetJson })),
}

const webRoot = new URL('fixtures/web', import.meta.url).pathname

const respond = (url: URL, body: HttpClientRequest.HttpClientRequest['body']): Response => {
  const firstPage = P.isTagged(body, 'Uint8Array') && Str.includes('"page":1')(new TextDecoder().decode(body.body))
  const gallery = galleryResponse({ url, page: firstPage ? 1 : 2 })
  if (Option.isSome(gallery)) {
    return gallery.value
  }

  if (url.toString() === tokenUri || url.hostname === 'www.googleapis.com') {
    const google = googleResponse(url)

    return Response.json(google.body, { status: google.status })
  }

  if (Str.endsWith('/get_items')(url.pathname)) {
    return Response.json({
      service_response: { 'todo.shopping': { items: [{ uid: 'a1', summary: 'Eggs', status: 'needs_action' }] } },
    })
  }

  if (url.pathname === '/api/states/switch.zone_a') {
    return Response.json({ entity_id: 'switch.zone_a', state: 'on', attributes: { friendly_name: 'Zone A' } })
  }

  if (url.pathname === '/api/states/media_player.music') {
    return Response.json({
      entity_id: 'media_player.music',
      state: 'playing',
      attributes: {
        friendly_name: 'Music',
        media_title: 'Song',
        entity_picture: '/api/media_player_proxy/media_player.music?token=art-token&cache=1',
      },
    })
  }

  if (Str.startsWith('/api/states/')(url.pathname)) {
    return Response.json({ message: 'Entity not found.' }, { status: 404 })
  }

  if (url.pathname === '/api/services/switch/turn_on') {
    return Response.json([])
  }

  if (url.pathname === '/api/media_player_proxy/media_player.music') {
    return new Response('PNG', { headers: { 'content-type': 'image/png' } })
  }

  return new Response(null, { status: 401 })
}

const upstream = HttpClient.make((request, url) =>
  Effect.succeed(HttpClientResponse.fromWeb(request, respond(url, request.body)))
)

const LogbookLayer = LogbookFeed.layer.pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))))

const GalleryLayers = Layer.merge(ImmichFeed.layer, ReadyMediaFeed.layer).pipe(
  Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(galleryConfig)))
)

const ServicesLayer = Layer.mergeAll(CalendarFeedLive, HomeAssistantApiLive, LogbookLayer, GalleryLayers).pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      Layer.succeed(FrameTimezone, { timezone: IanaTimezone.make('America/New_York') }),
      Layer.effect(
        CalendarConfig,
        makeServiceAccount.pipe(
          Effect.map((serviceAccount) =>
            CalendarConfig.of({ calendarId, serviceAccount, calendarColor: Option.none() })
          )
        )
      ),
      Layer.succeed(HomeAssistantConfig, {
        url: 'http://ha.example.test:8123',
        token: Redacted.make('ha-token'),
        weatherEntity: 'weather.home',
        shoppingEntity: 'todo.shopping',
        media: testMedia,
      }),
      Layer.succeed(HttpClient.HttpClient, upstream)
    )
  )
)

const { handler, dispose } = HttpRouter.toWebHandler(
  frameRoutes({ webAssets: WebAssets.Directory({ webRoot }), buildId: Option.none() }).pipe(
    Layer.provide(FrameHandlersLive),
    Layer.provide(ServicesLayer),
    Layer.provide(Layer.merge(BunServices.layer, BunHttpPlatform.layer))
  ),
  { disableLogger: true }
)

afterAll(() => dispose())

class TestRequestError extends Schema.TaggedError<TestRequestError, { readonly brand: unique symbol }>()(
  'TestRequestError',
  {
    cause: Schema.Defect(),
  }
) {}

const readText = (response: Response) =>
  Effect.tryPromise({
    try: () => response.text(),
    catch: (cause) => TestRequestError.make({ cause }),
  })

const decodeHealth = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ status: Schema.String, version: Schema.String }))
)

const encodeJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

const send = Effect.fn('test.send')(function* (request: Request) {
  const response = yield* Effect.tryPromise({
    try: () => handler(request),
    catch: (cause) => TestRequestError.make({ cause }),
  })

  const body = yield* Effect.tryPromise({
    try: () => response.text(),
    catch: (cause) => TestRequestError.make({ cause }),
  })

  return { status: response.status, body, headers: response.headers }
})

const RpcRequestEnvelope = Schema.TaggedStruct('Request', {
  id: Schema.String,
  tag: Schema.String,
  payload: Schema.Unknown,
  headers: Schema.Array(Schema.Unknown),
})

const rpc = (tag: string, payload: Option.Option<Readonly<Record<string, string>>> = Option.none()) =>
  encodeJson(RpcRequestEnvelope.make({ id: '1', tag, payload: Option.getOrNull(payload), headers: [] })).pipe(
    Effect.flatMap((body) =>
      send(
        new Request('http://frame.test/rpc', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        })
      )
    ),
    Effect.map((response) => response.body)
  )

const get = (path: string) => send(new Request(`http://frame.test${path}`))

describe('frame server', () => {
  it.effect('passes the configured timeout to the live Home Assistant adapter', () =>
    Effect.gen(function* () {
      const account = yield* makeServiceAccount
      const key = yield* encodeJson({
        type: 'service_account',
        client_email: account.clientEmail,
        private_key: Redacted.value(account.privateKey),
      })
      const env = {
        GOOGLE_CALENDAR_ID: calendarId,
        GOOGLE_SERVICE_ACCOUNT_KEY: key,
        HOME_ASSISTANT_URL: 'http://ha.example.test:8123',
        HOME_ASSISTANT_TOKEN: 'fixture-ha-token',
        HOME_ASSISTANT_TIMEOUT: '2 seconds',
      }
      const dependencies = Layer.merge(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env })),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make(() => Effect.never)
        )
      )
      const api = yield* HomeAssistantApi.pipe(Effect.provide(FrameAppLive.pipe(Layer.provide(dependencies))))
      const write = yield* api
        .addShoppingItem(ShoppingItemAddition.make({ summary: 'Bread' }))
        .pipe(Effect.flip, Effect.forkChild)
      yield* TestClock.adjust('2 seconds')
      const error = yield* Fiber.join(write)
      assert.strictEqual(error._tag, 'HomeAssistantUnreachableError')
    })
  )

  it.effect('reports readiness with the version embedded in the served page', () =>
    Effect.gen(function* () {
      const health = yield* get('/health')
      const page = yield* get('/')
      const { version } = yield* decodeHealth(health.body)

      assert.strictEqual(health.status, 200)
      assert.match(version, /^[\da-f]+-\d+$/u)
      assert.include(page.body, `<meta name="frame-version" content="${version}" />`)
    })
  )

  it.effect('reports an injected build id instead of the fingerprint', () =>
    Effect.gen(function* () {
      const injected = HttpRouter.toWebHandler(
        frameRoutes({ webAssets: WebAssets.Directory({ webRoot }), buildId: Option.some('build-42') }).pipe(
          Layer.provide(FrameHandlersLive),
          Layer.provide(ServicesLayer),
          Layer.provide(Layer.merge(BunServices.layer, BunHttpPlatform.layer))
        ),
        { disableLogger: true }
      )

      const response = yield* Effect.tryPromise({
        try: () => injected.handler(new Request('http://frame.test/health')).then((res) => res.text()),
        catch: (cause) => TestRequestError.make({ cause }),
      })

      yield* Effect.tryPromise({ try: () => injected.dispose(), catch: (cause) => TestRequestError.make({ cause }) })

      const decoded = yield* decodeHealth(response)

      assert.strictEqual(decoded.version, 'build-42')
    })
  )

  it.effect('serves only album photos and allows only cached gallery image paths', () =>
    Effect.gen(function* () {
      const photos = yield* rpc('GetAmbientPhotos')
      assert.include(photos, '"_tag":"Success"')
      assert.include(photos, otherPhoto)
      assert.notInclude(photos, video)
      assert.notInclude(photos, galleryConfig.IMMICH_API_KEY)

      const preview = yield* get(`/api/immich/photo/${photo}`)
      assert.strictEqual(preview.status, 200)
      assert.strictEqual(preview.headers.get('content-type'), 'image/jpeg')
      assert.strictEqual(preview.body, 'preview')
      const missing = yield* get(`/api/immich/photo/${otherPhoto}`)
      assert.strictEqual(missing.status, 502)
      assert.strictEqual(missing.body, 'Image unavailable')
      assert.strictEqual((yield* get(`/api/immich/photo/${unlistedPhoto}`)).status, 404)
      assert.strictEqual((yield* get('/api/immich/photo/%2fother')).status, 404)

      const titles = yield* rpc('GetReadyToWatch')
      assert.include(titles, '"_tag":"Success"')
      assert.include(titles, 'The Paper Kite')
      assert.notInclude(titles, galleryConfig.SEERR_API_KEY)
      assert.notInclude(titles, '/paper-kite.jpg')

      const poster = yield* get('/api/media-feed/poster/movie-101')
      assert.strictEqual(poster.status, 200)
      assert.strictEqual(poster.headers.get('content-type'), 'image/jpeg')
      assert.include(poster.headers.get('cache-control'), 'private')
      assert.strictEqual(poster.body, 'poster')
      assert.strictEqual((yield* get('/api/media-feed/poster/tv-102')).status, 404)
      assert.strictEqual((yield* get('/api/media-feed/poster/movie-999')).status, 404)
    })
  )

  it.effect('serves calendar occurrences through RPC and the live calendar adapter', () =>
    Effect.gen(function* () {
      const body = yield* rpc('GetCalendar', Option.some({ from: '2026-11-07', to: '2026-11-08' }))

      assert.include(body, 'Grandparents visiting')
      assert.include(body, '"_tag":"Success"')
    })
  )

  it.effect('serves shopping items through RPC and the live Home Assistant adapter', () =>
    Effect.gen(function* () {
      const body = yield* rpc('GetShopping')

      assert.include(body, 'Eggs')
    })
  )

  it.effect('serves an empty Logbook report through RPC when Logbook is unconfigured', () =>
    Effect.gen(function* () {
      const body = yield* rpc('GetLogbookDue')

      assert.include(body, '"_tag":"Success"')
      assert.include(body, '"generatedOn":"","overdue":[],"dueSoon":[],"warrantiesExpiring":[]')
    })
  )

  it.effect('maps an unconfigured Logbook completion to UpstreamUnavailable', () =>
    Effect.gen(function* () {
      const body = yield* rpc(
        'CompleteLogbookTask',
        Option.some({ assetId: 'bicycle', scheduleId: 'tune-up', commandId: 'frame-attempt-1' })
      )

      assert.include(body, '"_tag":"UpstreamUnavailable"')
      assert.include(body, '"source":"logbook"')
    })
  )

  it.effect('returns a credential-free failure when Home Assistant rejects the token', () =>
    Effect.gen(function* () {
      const body = yield* rpc('GetWeather')

      assert.include(body, 'UpstreamUnavailable')
      assert.notInclude(body, 'ha-token')
    })
  )

  it.effect('runs an allowed media action through RPC and returns the refreshed media', () =>
    Effect.gen(function* () {
      const body = yield* rpc(
        'RunMediaAction',
        Option.some(MediaAction.cases.ZoneOn.make({ entityId: 'switch.zone_a' }))
      )

      assert.include(body, '"_tag":"Success"')
      assert.include(body, 'Zone A')
      assert.notInclude(body, 'art-token')
    })
  )

  it.effect('returns only preset IDs and labels through media RPC', () =>
    Effect.gen(function* () {
      const body = yield* rpc('GetMedia')

      const publicPreset = yield* encodeJson(preset)
      assert.include(body, publicPreset)
      assert.notInclude(body, presetMediaId)
      assert.notInclude(body, Str.split(presetScript, '.').at(-1) ?? '')
      assert.notInclude(body, 'ha-token')
    })
  )

  it.effect('refuses a media action for an entity that is not configured', () =>
    Effect.gen(function* () {
      const body = yield* rpc(
        'RunMediaAction',
        Option.some(MediaAction.cases.ZoneOn.make({ entityId: 'switch.front_door' }))
      )

      assert.include(body, 'MediaActionRejected')
    })
  )

  it.effect('proxies artwork for configured players only', () =>
    Effect.gen(function* () {
      const art = yield* send(new Request('http://frame.test/media/art/media_player.music?v=1'))
      const foreign = yield* get('/media/art/media_player.neighbor')

      assert.strictEqual(art.status, 200)
      assert.strictEqual(art.body, 'PNG')
      assert.strictEqual(foreign.status, 404)
    })
  )

  it.effect('serves built assets and falls back to index.html without escaping the web root', () =>
    Effect.gen(function* () {
      const asset = yield* get('/assets/app.js')
      const route = yield* get('/calendar/week')
      const traversal = yield* get('/../server.test.ts')

      assert.include(asset.body, 'frame-fixture')
      assert.include(route.body, '<title>frame</title>')
      assert.include(traversal.body, '<title>frame</title>')
    })
  )

  it.effect('serves embedded SPA assets with content types, cache headers, and version stamping', () =>
    Effect.gen(function* () {
      const web = yield* readEmbeddedWeb(webRoot).pipe(Effect.provide(BunServices.layer))

      const embedded = HttpRouter.toWebHandler(
        frameRoutes({ webAssets: WebAssets.Embedded({ web }), buildId: Option.none() }).pipe(
          Layer.provide(FrameHandlersLive),
          Layer.provide(ServicesLayer),
          Layer.provide(Layer.merge(BunServices.layer, BunHttpPlatform.layer))
        ),
        { disableLogger: true }
      )

      const fetchEmbedded = (path: string) =>
        Effect.tryPromise({
          try: () => embedded.handler(new Request(`http://frame.test${path}`)),
          catch: (cause) => TestRequestError.make({ cause }),
        })

      const healthResponse = yield* fetchEmbedded('/health')
      const pageResponse = yield* fetchEmbedded('/calendar/week')
      const assetResponse = yield* fetchEmbedded('/assets/app.js')
      const traversalResponse = yield* fetchEmbedded('/../server.test.ts')

      const healthBody = yield* readText(healthResponse)
      const { version } = yield* decodeHealth(healthBody)
      const pageBody = yield* readText(pageResponse)
      const assetBody = yield* readText(assetResponse)
      const traversalBody = yield* readText(traversalResponse)

      yield* Effect.tryPromise({ try: () => embedded.dispose(), catch: (cause) => TestRequestError.make({ cause }) })

      assert.strictEqual(healthResponse.status, 200)
      assert.include(pageBody, `<meta name="frame-version" content="${version}" />`)
      assert.strictEqual(assetResponse.status, 200)
      assert.strictEqual(assetResponse.headers.get('content-type'), 'text/javascript; charset=utf-8')
      assert.strictEqual(assetResponse.headers.get('cache-control'), 'public, max-age=31536000, immutable')
      assert.include(assetBody, 'frame-fixture')
      assert.include(traversalBody, '<title>frame</title>')
    })
  )
})
