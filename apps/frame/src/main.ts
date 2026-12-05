import * as BunHttpClient from '@effect/platform-bun/BunHttpClient'
import * as BunHttpServer from '@effect/platform-bun/BunHttpServer'
import * as BunRuntime from '@effect/platform-bun/BunRuntime'
import * as BunServices from '@effect/platform-bun/BunServices'
import * as Config from 'effect/Config'
import * as Effect from 'effect/Effect'
import * as HttpMiddleware from 'effect/http/HttpMiddleware'
import * as HttpRouter from 'effect/http/HttpRouter'
import * as Layer from 'effect/Layer'
import * as OtlpSerialization from 'effect/observability/OtlpSerialization'
import * as OtlpTracer from 'effect/observability/OtlpTracer'

import { FrameAppLive } from './app.js'
import { frameRoutes, WebAssets } from './server.js'
import { FrameEnvFileLive } from './settings.js'

const FrameServicesLive = FrameAppLive.pipe(Layer.provide(BunHttpClient.layer))

const TracingLive = OtlpTracer.layerFromConfig({ resource: { serviceName: 'frame' } }).pipe(
  Layer.provide([BunHttpClient.layer, OtlpSerialization.layerProtobuf])
)

const HttpServerLive = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Int('FRAME_PORT').pipe(Config.withDefault(8080))
    const webRoot = yield* Config.NonEmptyString('FRAME_WEB_ROOT').pipe(Config.withDefault('web/dist'))
    const buildId = yield* Config.NonEmptyString('FRAME_BUILD_ID').pipe(Config.option)

    const routes = frameRoutes({ webAssets: WebAssets.Directory({ webRoot }), buildId }).pipe(
      Layer.provide(FrameServicesLive)
    )

    return HttpRouter.serve(routes).pipe(
      Layer.provide([
        BunHttpServer.layer({ hostname: '0.0.0.0', port }),
        HttpMiddleware.layerTracerDisabledForUrls(['/health']),
        TracingLive,
      ])
    )
  })
)

const ConfigLive = FrameEnvFileLive.pipe(Layer.provide(BunServices.layer))

HttpServerLive.pipe(Layer.provide(ConfigLive), Layer.launch, BunRuntime.runMain)
