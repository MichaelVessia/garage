import * as Cache from 'effect/Cache'
import * as Config from 'effect/Config'
import * as Context from 'effect/Context'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as FetchHttpClient from 'effect/http/FetchHttpClient'
import * as Headers from 'effect/http/Headers'
import * as HttpClient from 'effect/http/HttpClient'
import * as HttpClientRequest from 'effect/http/HttpClientRequest'
import * as HttpClientResponse from 'effect/http/HttpClientResponse'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Redacted from 'effect/Redacted'
import * as Ref from 'effect/Ref'
import * as Schema from 'effect/Schema'
import * as Semaphore from 'effect/Semaphore'
import * as Str from 'effect/String'

import { LogbookDue } from '#shared'
import type { LogbookTaskCompletion } from '#shared'

import { envInvalid } from '../errors.js'
import { jsonClient } from '../integration-http/index.js'
import { LogbookTimeout } from '../upstream-timeouts.js'

class LogbookError extends Schema.TaggedError<LogbookError, { readonly brand: unique symbol }>()('LogbookError', {
  code: Schema.Literals(['LOGBOOK_UNREACHABLE', 'LOGBOOK_HTTP_ERROR', 'LOGBOOK_DECODE_ERROR']),
}) {}

const ACCESS_ID = 'cf-access-client-id'
const ACCESS_SECRET = 'cf-access-client-secret'
const REPORT_TTL = Duration.hours(1)
const CompletionReceipt = Schema.Struct({ stream: Schema.String, version: Schema.Int })

const emptyReport: LogbookDue = {
  generatedOn: '',
  overdue: [],
  dueSoon: [],
  warrantiesExpiring: [],
  pendingRepairs: [],
}

const optionalConfig = <A>(name: string, config: Config.Config<A>) =>
  config.pipe(
    Config.option,
    Effect.mapError(() => envInvalid({ variable: name, reason: 'expected a non-empty value' }))
  )

export class LogbookFeed extends Context.Service<
  LogbookFeed,
  {
    readonly due: Effect.Effect<LogbookDue, LogbookError>
    readonly complete: (completion: LogbookTaskCompletion) => Effect.Effect<LogbookDue, LogbookError>
  }
>()('@garage/frame/logbook/services/LogbookFeed') {
  public static readonly make = Effect.gen(function* () {
    const baseUrl = yield* optionalConfig('LOGBOOK_URL', Config.NonEmptyString('LOGBOOK_URL'))

    if (Option.isNone(baseUrl)) {
      return LogbookFeed.of({
        due: Effect.succeed(emptyReport).pipe(Effect.withSpan('frame.logbook.due')),
        complete: () =>
          Effect.fail(LogbookError.make({ code: 'LOGBOOK_UNREACHABLE' })).pipe(
            Effect.withSpan('frame.logbook.complete')
          ),
      })
    }

    const url = Option.liftThrowable((value: string) => new URL(value))(baseUrl.value)
    if (Option.isNone(url) || (url.value.protocol !== 'https:' && url.value.protocol !== 'http:')) {
      return yield* envInvalid({ variable: 'LOGBOOK_URL', reason: 'expected an HTTP or HTTPS URL' })
    }
    const assetOrigin = url.value.origin
    const clientId = yield* optionalConfig(
      'LOGBOOK_ACCESS_CLIENT_ID',
      Config.NonEmptyString('LOGBOOK_ACCESS_CLIENT_ID')
    )
    const secret = yield* optionalConfig(
      'LOGBOOK_ACCESS_CLIENT_SECRET',
      Config.Redacted('LOGBOOK_ACCESS_CLIENT_SECRET')
    )
    const client = yield* HttpClient.HttpClient
    const redactedNames = yield* Headers.CurrentRedactedNames
    const timeout = yield* LogbookTimeout

    const applyAuth = (request: HttpClientRequest.HttpClientRequest) => {
      const accepted = HttpClientRequest.acceptJson(request)
      const identified = Option.isSome(clientId)
        ? HttpClientRequest.setHeader(accepted, ACCESS_ID, clientId.value)
        : accepted

      return Option.isSome(secret)
        ? HttpClientRequest.setHeader(identified, ACCESS_SECRET, Redacted.value(secret.value))
        : identified
    }

    const json = jsonClient({
      client,
      baseUrl: baseUrl.value,
      applyAuth,
      errors: {
        unreachable: () => LogbookError.make({ code: 'LOGBOOK_UNREACHABLE' }),
        httpError: () => LogbookError.make({ code: 'LOGBOOK_HTTP_ERROR' }),
        decodeError: () => LogbookError.make({ code: 'LOGBOOK_DECODE_ERROR' }),
      },
    })

    const request = <A>(effect: Effect.Effect<A, LogbookError>) =>
      effect.pipe(
        Effect.provideService(Headers.CurrentRedactedNames, [...redactedNames, ACCESS_ID, ACCESS_SECRET]),
        Effect.provideService(FetchHttpClient.RequestInit, { redirect: 'manual' }),
        Effect.timeoutOrElse({
          duration: timeout,
          orElse: () => Effect.fail(LogbookError.make({ code: 'LOGBOOK_UNREACHABLE' })),
        })
      )

    const lastGood = yield* Ref.make(Option.none<LogbookDue>())
    const download = json.getJson('/frame/due', LogbookDue).pipe(Effect.map((report) => ({ ...report, assetOrigin })))
    const remember = (report: LogbookDue) => Ref.set(lastGood, Option.some(report))
    const cache = yield* Cache.makeWith((_key: 'due') => request(download).pipe(Effect.tap(remember)), {
      capacity: 1,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? REPORT_TTL : Duration.zero),
    })

    // Keep due reads from filling the cache between the write and the projection update.
    const reportLock = yield* Semaphore.make(1)
    const completeUrl = `${Str.replace(/\/$/u, '')(Str.trim(baseUrl.value))}/v1/CompleteTask`
    const freshDue = Cache.get(cache, 'due')

    const completeAndRefresh = ({ assetId, scheduleId, commandId }: LogbookTaskCompletion) =>
      request(
        Effect.gen(function* () {
          const post = HttpClientRequest.post(completeUrl).pipe(
            HttpClientRequest.bodyJsonUnsafe({
              target: assetId,
              commandId,
              input: { scheduleId, performedBy: 'diy' },
            }),
            applyAuth
          )
          const response = yield* json.execute(post)
          const { stream, version } = yield* HttpClientResponse.schemaBodyJson(CompletionReceipt)(response).pipe(
            Effect.tapError(() => Effect.logDebug('Invalid Logbook completion response')),
            Effect.mapError(() => LogbookError.make({ code: 'LOGBOOK_DECODE_ERROR' }))
          )

          yield* json.getJson('/v1/HomeCatalog/home', Schema.Unknown, [
            ['stream', stream],
            ['version', version],
          ])

          return yield* download
        })
      )

    return LogbookFeed.of({
      complete: (completion) =>
        reportLock
          .withPermit(
            Effect.gen(function* () {
              yield* Cache.invalidate(cache, 'due')
              const report = yield* completeAndRefresh(completion)
              yield* remember(report)
              yield* Cache.set(cache, 'due', report)
              return report
            })
          )
          .pipe(Effect.withSpan('frame.logbook.complete')),
      due: reportLock.withPermit(freshDue).pipe(
        Effect.catchTag('LogbookError', (error) =>
          Ref.get(lastGood).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () => Effect.fail(error),
                onSome: (report) =>
                  Effect.logWarning('Serving stale Logbook report').pipe(
                    Effect.annotateLogs({ code: error.code }),
                    Effect.as(report)
                  ),
              })
            )
          )
        ),
        Effect.withSpan('frame.logbook.due')
      ),
    })
  })

  public static readonly layer = Layer.effect(this, this.make)
}
