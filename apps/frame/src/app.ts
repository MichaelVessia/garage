import * as Config from 'effect/Config'
import type * as Context from 'effect/Context'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import type * as HttpClient from 'effect/http/HttpClient'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'

import { CalendarFeedLive } from './calendar/http.js'
import { CalendarConfigLive } from './calendar/services.js'
import type { CalendarFeed } from './calendar/services.js'
import { envInvalid } from './errors.js'
import type { CalendarError, HomeAssistantError } from './errors.js'
import { FrameHandlersLive } from './handlers.js'
import { HomeAssistantApiLive } from './home-assistant/http.js'
import { HomeAssistantConfigLive } from './home-assistant/services.js'
import type { HomeAssistantApi } from './home-assistant/services.js'
import { ImmichFeed } from './immich/services.js'
import { LogbookFeed } from './logbook/services.js'
import { ReadyMediaFeed } from './media-feed/services.js'
import { FrameTimezoneLive } from './settings.js'
import type { FrameTimezone } from './settings.js'
import {
  CalendarTimeout,
  HomeAssistantTimeout,
  ImmichTimeout,
  LogbookTimeout,
  SeerrTimeout,
  TmdbTimeout,
} from './upstream-timeouts.js'

const CalendarLive = CalendarFeedLive.pipe(Layer.provide(CalendarConfigLive))

const HomeAssistantLive = HomeAssistantApiLive.pipe(Layer.provide(HomeAssistantConfigLive))

const timeoutFromConfig = (reference: Context.Reference<Duration.Duration>, variable: string) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const duration = yield* Config.Duration(variable).pipe(Config.option)
      if (Option.isNone(duration)) {
        return Layer.empty
      }
      if (!Duration.isFinite(duration.value) || !Duration.isPositive(duration.value)) {
        return yield* envInvalid({ variable, reason: 'expected a finite positive duration' })
      }
      return Layer.succeed(reference, duration.value)
    })
  )

const FrameTimeoutsLive = Layer.mergeAll(
  timeoutFromConfig(CalendarTimeout, 'GOOGLE_CALENDAR_TIMEOUT'),
  timeoutFromConfig(HomeAssistantTimeout, 'HOME_ASSISTANT_TIMEOUT'),
  timeoutFromConfig(LogbookTimeout, 'LOGBOOK_TIMEOUT'),
  timeoutFromConfig(ImmichTimeout, 'IMMICH_TIMEOUT'),
  timeoutFromConfig(SeerrTimeout, 'SEERR_TIMEOUT'),
  timeoutFromConfig(TmdbTimeout, 'TMDB_TIMEOUT')
)

const FrameAdaptersLive = Layer.mergeAll(
  CalendarLive,
  HomeAssistantLive,
  LogbookFeed.layer,
  ImmichFeed.layer,
  ReadyMediaFeed.layer
).pipe(Layer.provideMerge(Layer.merge(FrameTimezoneLive, FrameTimeoutsLive)))

type FrameAppServices =
  | Layer.Success<typeof FrameHandlersLive>
  | CalendarFeed
  | HomeAssistantApi
  | ImmichFeed
  | ReadyMediaFeed
  | LogbookFeed
  | FrameTimezone

type FrameAppError = CalendarError | HomeAssistantError | Config.ConfigError

/** Composed frame RPC handlers and live upstream adapters; caller provides `HttpClient` and config. */
export const FrameAppLive: Layer.Layer<FrameAppServices, FrameAppError, HttpClient.HttpClient> = FrameHandlersLive.pipe(
  Layer.provideMerge(FrameAdaptersLive)
)
