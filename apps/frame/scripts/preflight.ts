import * as BunHttpClient from '@effect/platform-bun/BunHttpClient'
import * as BunHttpServer from '@effect/platform-bun/BunHttpServer'
import * as BunRuntime from '@effect/platform-bun/BunRuntime'
import * as BunServices from '@effect/platform-bun/BunServices'
import * as Arr from 'effect/Array'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as Deferred from 'effect/Deferred'
import * as Effect from 'effect/Effect'
import * as FileSystem from 'effect/FileSystem'
import * as HashMap from 'effect/HashMap'
import * as HttpClient from 'effect/http/HttpClient'
import * as HttpClientResponse from 'effect/http/HttpClientResponse'
import * as HttpRouter from 'effect/http/HttpRouter'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as ChildProcess from 'effect/process/ChildProcess'
import * as ChildProcessSpawner from 'effect/process/ChildProcessSpawner'
import * as Ref from 'effect/Ref'
import * as Schedule from 'effect/Schedule'
import * as Schema from 'effect/Schema'
import * as Socket from 'effect/socket/Socket'
import * as Str from 'effect/String'

import { IanaTimezone, MediaSnapshot, MusicPresetId, Weather } from '#shared'

import { CalendarFeed } from '../src/calendar/services.js'
import { FrameHandlersLive } from '../src/handlers.js'
import { HomeAssistantApi } from '../src/home-assistant/services.js'
import { ImmichFeed } from '../src/immich/services.js'
import { LogbookFeed } from '../src/logbook/services.js'
import { ReadyMediaFeed } from '../src/media-feed/services.js'
import { frameRoutes, WebAssets } from '../src/server.js'
import { FrameTimezone } from '../src/settings.js'
import { PreflightFailed } from './errors.js'

const SERVER_PORT = 8099

const DEVTOOLS_PORT = 9333

const SCREENS = ['Today', 'Calendar', 'Shopping', 'Media', 'Logbook'] as const

const DevtoolsTarget = Schema.Struct({ webSocketDebuggerUrl: Schema.String })

const CdpMessage = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optional(Schema.Int),
    method: Schema.optional(Schema.String),
    params: Schema.optional(Schema.Unknown),
    result: Schema.optional(Schema.Unknown),
  })
)

const EvaluateResult = Schema.Struct({ result: Schema.Struct({ value: Schema.optional(Schema.Unknown) }) })

const CdpParams = Schema.Record(Schema.String, Schema.Union([Schema.String, Schema.Finite, Schema.Boolean]))

type CdpParams = typeof CdpParams.Type

const CdpRequest = Schema.fromJsonString(Schema.Struct({ id: Schema.Int, method: Schema.String, params: CdpParams }))

type CdpMessage = typeof CdpMessage.Type

const ExceptionParams = Schema.Struct({
  exceptionDetails: Schema.Struct({
    text: Schema.String,
    exception: Schema.optional(Schema.Struct({ description: Schema.optional(Schema.String) })),
  }),
})

const ConsoleParams = Schema.Struct({
  type: Schema.String,
  args: Schema.Array(
    Schema.Struct({ value: Schema.optional(Schema.Unknown), description: Schema.optional(Schema.String) })
  ),
})

const fail = (check: string, detail: string) => PreflightFailed.make({ check, message: `${check}: ${detail}` })

// Builds Chromium 106 (matching Android System WebView 106) from the flake.
const buildChromium = Effect.fn('frame.preflight.buildChromium')(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  const output = yield* spawner.string(
    ChildProcess.make(
      'nix',
      ['build', '--no-link', '--no-write-lock-file', '--print-out-paths', '../..#chromium-webview-106'],
      {
        stderr: 'inherit',
        forceKillAfter: '5 seconds',
      }
    )
  )

  const chromium = Str.trim(output)

  if (chromium === '') {
    return yield* fail('build', 'nix build did not print a store path for chromium-webview-106')
  }

  return chromium
})

const PreflightAdapters = Layer.mergeAll(
  Layer.succeed(FrameTimezone, { timezone: IanaTimezone.make('America/New_York') }),
  Layer.succeed(CalendarFeed, { occurrences: () => Effect.succeed([]) }),
  Layer.mock(HomeAssistantApi, {
    weather: Effect.succeed(
      Weather.make({
        condition: 'sunny',
        temperature: 70,
        temperatureUnit: '°F',
        feelsLike: null,
        humidity: null,
        wind: null,
        uvIndex: null,
        hourly: [],
        forecast: [],
      })
    ),
    shoppingItems: Effect.succeed([]),
    media: Effect.succeed(
      MediaSnapshot.make({
        spotify: null,
        cards: [],
        presets: [{ id: MusicPresetId.make('demo'), label: 'Demo playlist' }],
      })
    ),
  }),
  ImmichFeed.layer,
  LogbookFeed.layer,
  ReadyMediaFeed.layer
).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({}))))

const PreflightServices = FrameHandlersLive.pipe(Layer.provideMerge(PreflightAdapters))

const PreflightRoutes = frameRoutes({
  webAssets: WebAssets.Directory({ webRoot: 'web/dist' }),
  buildId: Option.some('preflight'),
}).pipe(Layer.provide(PreflightServices))

const PreflightServer = HttpRouter.serve(PreflightRoutes, { disableLogger: true }).pipe(
  Layer.provide(BunHttpServer.layer({ hostname: '127.0.0.1', port: SERVER_PORT }))
)

const waitUntilReachable = (url: string, check: string) =>
  HttpClient.HttpClient.pipe(
    Effect.flatMap((client) => client.get(url)),
    Effect.retry({ schedule: Schedule.spaced('250 millis'), times: 120 }),
    Effect.mapError(() => fail(check, `${url} never answered`))
  )

// A minimal Chrome DevTools Protocol session over the page's WebSocket.
const openPage = Effect.fn('frame.preflight.openPage')(function* () {
  const client = yield* HttpClient.HttpClient

  const target = yield* client.put(`http://127.0.0.1:${DEVTOOLS_PORT}/json/new?about:blank`).pipe(
    Effect.flatMap(HttpClientResponse.schemaBodyJson(DevtoolsTarget)),
    Effect.mapError(() => fail('browser', 'could not open a DevTools page'))
  )

  const socket = yield* Socket.makeWebSocket(target.webSocketDebuggerUrl)
  const pull = yield* Socket.readerString(socket)
  const { write } = yield* socket.writer
  const nextId = yield* Ref.make(0)
  const replies = yield* Ref.make(HashMap.empty<number, Deferred.Deferred<unknown>>())
  const scriptErrors = yield* Ref.make<ReadonlyArray<string>>([])

  const onEvent = Effect.fn('frame.preflight.onEvent')(function* (message: CdpMessage) {
    if (message.method === 'Runtime.exceptionThrown') {
      const { exceptionDetails } = yield* Schema.decodeUnknownEffect(ExceptionParams)(message.params)
      const description = exceptionDetails.exception?.description ?? exceptionDetails.text
      yield* Ref.update(scriptErrors, Arr.append(description))
    }

    if (message.method === 'Runtime.consoleAPICalled') {
      const { type, args } = yield* Schema.decodeUnknownEffect(ConsoleParams)(message.params)

      if (type === 'error') {
        const text = Arr.join(
          Arr.map(args, (arg) => arg.description ?? String(arg.value)),
          ' '
        )

        yield* Ref.update(scriptErrors, Arr.append(`console.error: ${text}`))
      }
    }
  })

  const onFrame = (frame: string) =>
    Schema.decodeEffect(CdpMessage)(frame).pipe(
      Effect.flatMap((message) =>
        message.id === undefined
          ? onEvent(message)
          : Ref.get(replies).pipe(
              Effect.flatMap((pending) =>
                Option.match(HashMap.get(pending, message.id ?? -1), {
                  onNone: () => Effect.void,
                  onSome: (reply) => Deferred.succeed(reply, message.result),
                })
              )
            )
      ),
      Effect.tapError((failure) => Effect.logDebug('Unreadable DevTools frame', failure)),
      Effect.ignore
    )

  yield* pull.pipe(
    Effect.flatMap((frames) => Effect.forEach(frames, onFrame, { concurrency: 1, discard: true })),
    Effect.forever,
    Effect.tapError((failure) => Effect.logDebug('DevTools socket closed', failure)),
    Effect.ignore,
    Effect.forkScoped
  )

  const send = Effect.fn('frame.preflight.send')(function* (method: string, params: CdpParams = {}) {
    const id = yield* Ref.updateAndGet(nextId, (n) => n + 1)
    const reply = yield* Deferred.make<unknown>()
    yield* Ref.update(replies, HashMap.set(id, reply))
    yield* Schema.encodeEffect(CdpRequest)({ id, method, params }).pipe(Effect.flatMap(write), Effect.orDie)

    return yield* Deferred.await(reply).pipe(
      Effect.timeoutOrElse({
        duration: '10 seconds',
        orElse: () => Effect.fail(fail('browser', `${method} timed out`)),
      })
    )
  })

  const holds = (expression: string) =>
    send('Runtime.evaluate', { expression, returnByValue: true }).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(EvaluateResult)),
      Effect.map(({ result }) => result.value === true),
      Effect.tapError((failure) => Effect.logDebug('Page check not evaluable yet', failure)),
      Effect.orElseSucceed(() => false)
    )

  const waitFor = (check: string, expression: string) =>
    holds(expression).pipe(
      Effect.repeat({ until: (held) => held, schedule: Schedule.spaced('250 millis'), times: 80 }),
      Effect.flatMap((held) =>
        held
          ? Effect.void
          : Ref.get(scriptErrors).pipe(
              Effect.flatMap((errors) =>
                Effect.fail(
                  fail(
                    check,
                    Arr.isReadonlyArrayNonEmpty(errors)
                      ? `timed out after 20 s; script errors:\n${Arr.join(errors, '\n')}`
                      : 'timed out after 20 s'
                  )
                )
              )
            )
      )
    )

  yield* send('Runtime.enable')
  yield* send('Page.enable')
  yield* send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false })

  return { send, holds, waitFor, scriptErrors }
})

const loaded = `!/Loading|unavailable|Offline/.test(document.body.innerText)`

// Match the rail label, not the whole item: Shopping and Logbook can show count badges.
const clickScreen = (screen: string) =>
  `(() => { const b = [...document.querySelectorAll('.rail-item')].find((el) => el.querySelector('.rail-label')?.innerText.trim().toLowerCase() === '${Str.toLowerCase(screen)}'); if (b) b.click(); return b !== undefined })()`

const quickPlayInView = `(() => {
  const card = document.querySelector('.quick-play');
  if (!card) return true;
  const bounds = card.getBoundingClientRect();
  const grid = card.parentElement.getBoundingClientRect();
  return bounds.top >= grid.top && bounds.bottom <= grid.bottom;
})()`

const preflight = Effect.fn('frame.preflight')(function* () {
  const chromium = yield* buildChromium()
  const url = `http://127.0.0.1:${SERVER_PORT}/`
  const fs = yield* FileSystem.FileSystem
  const profile = yield* fs.makeTempDirectoryScoped({ prefix: 'garage-frame-preflight-' })
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  yield* Layer.build(PreflightServer)
  yield* spawner.spawn(
    ChildProcess.make(
      `${chromium}/bin/chromium-webview-106`,
      [
        '--headless',
        '--disable-gpu',
        '--no-sandbox',
        `--remote-debugging-port=${DEVTOOLS_PORT}`,
        `--user-data-dir=${profile}`,
        'about:blank',
      ],
      { stdout: 'ignore', stderr: 'ignore', forceKillAfter: '5 seconds' }
    )
  )
  yield* waitUntilReachable(`${url}health`, 'server')
  yield* waitUntilReachable(`http://127.0.0.1:${DEVTOOLS_PORT}/json/version`, 'browser')

  const page = yield* openPage()
  yield* page.send('Page.navigate', { url })
  yield* page.waitFor('mount', `!document.querySelector('#root') && document.querySelector('.rail') !== null`)
  yield* Effect.forEach(
    SCREENS,
    (screen) =>
      page
        .waitFor(`open ${screen}`, clickScreen(screen))
        .pipe(
          Effect.andThen(page.waitFor(`load ${screen}`, loaded)),
          Effect.andThen(screen === 'Media' ? page.waitFor('Quick Play in view', quickPlayInView) : Effect.void)
        ),
    { concurrency: 1, discard: true }
  )
  const errors = yield* Ref.get(page.scriptErrors)

  if (Arr.isReadonlyArrayNonEmpty(errors)) {
    return yield* fail('script errors', Arr.join(errors, '\n'))
  }

  yield* Effect.logInfo('Preflight passed in Chromium 106', { screens: SCREENS })
})

const ScriptLayer = Layer.mergeAll(BunServices.layer, BunHttpClient.layer, Socket.layerWebSocketConstructorGlobal)

BunRuntime.runMain(preflight().pipe(Effect.scoped, Effect.provide(ScriptLayer)))
