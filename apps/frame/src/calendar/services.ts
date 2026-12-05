import * as Config from 'effect/Config'
import * as Context from 'effect/Context'
import type * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Redacted from 'effect/Redacted'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'

import { EventColor } from '#shared'
import type { CalendarEvent } from '#shared'

import { envInvalid, envMissing } from '../errors.js'
import type { CalendarError } from '../errors.js'
import { configReaders } from '../integration-http/index.js'

export interface InstantRange {
  readonly start: DateTime.Utc
  readonly end: DateTime.Utc
}

interface ServiceAccount {
  readonly clientEmail: string
  readonly privateKey: Redacted.Redacted
  readonly tokenUri: string
}

interface CalendarConfigValue {
  readonly calendarId: string
  readonly serviceAccount: ServiceAccount
  readonly calendarColor: Option.Option<EventColor>
}

export class CalendarConfig extends Context.Service<CalendarConfig, CalendarConfigValue>()(
  '@garage/frame/calendar/services/CalendarConfig'
) {
  public static readonly make: Effect.Effect<CalendarConfigValue, CalendarError> = Effect.gen(function* () {
    const calendarId = yield* readRequiredString('GOOGLE_CALENDAR_ID')
    const serviceAccount = yield* readServiceAccount()
    const calendarColor = yield* readCalendarColor()

    return CalendarConfig.of({ calendarId, serviceAccount, calendarColor })
  })

  public static readonly layer: Layer.Layer<CalendarConfig, CalendarError> = Layer.effect(this, this.make)
}

export class CalendarFeed extends Context.Service<
  CalendarFeed,
  {
    readonly occurrences: (range: InstantRange) => Effect.Effect<ReadonlyArray<CalendarEvent>, CalendarError>
  }
>()('@garage/frame/calendar/services/CalendarFeed') {}

const { readRequiredSecret, readRequiredString } = configReaders(envMissing)

const ServiceAccountKey = Schema.fromJsonString(
  Schema.Struct({
    client_email: Schema.NonEmptyString,
    private_key: Schema.NonEmptyString,
    token_uri: Schema.optional(Schema.NonEmptyString),
  })
)

const readServiceAccount = Effect.fn('frame.calendar.readServiceAccount')(function* () {
  const key = yield* readRequiredSecret('GOOGLE_SERVICE_ACCOUNT_KEY')

  const decoded = yield* key.pipe(
    Redacted.value,
    Schema.decodeEffect(ServiceAccountKey),
    Effect.mapError(() =>
      envInvalid({
        variable: 'GOOGLE_SERVICE_ACCOUNT_KEY',
        reason: 'expected the JSON key file with client_email and private_key',
      })
    )
  )

  return {
    clientEmail: decoded.client_email,
    privateKey: Redacted.make(decoded.private_key),
    tokenUri: decoded.token_uri ?? 'https://oauth2.googleapis.com/token',
  } satisfies ServiceAccount
})

const readCalendarColor = Effect.fn('frame.calendar.readCalendarColor')(function* () {
  const raw = yield* Config.String('GOOGLE_CALENDAR_COLOR').pipe(
    Config.option,
    Effect.mapError(() => envMissing('GOOGLE_CALENDAR_COLOR'))
  )

  return yield* Option.match(raw, {
    onNone: () => Effect.succeed(Option.none<EventColor>()),
    onSome: (value) =>
      Schema.decodeEffect(EventColor)(Str.toLowerCase(Str.trim(value))).pipe(
        Effect.mapError(() => envInvalid({ variable: 'GOOGLE_CALENDAR_COLOR', reason: 'expected a #rrggbb colour' })),
        Effect.asSome
      ),
  })
})

export const CalendarConfigLive: Layer.Layer<CalendarConfig, CalendarError> = CalendarConfig.layer
