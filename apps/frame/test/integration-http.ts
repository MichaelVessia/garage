import * as Effect from 'effect/Effect'
import * as HttpClient from 'effect/http/HttpClient'
import type * as HttpClientRequest from 'effect/http/HttpClientRequest'
import * as HttpClientResponse from 'effect/http/HttpClientResponse'
import * as Layer from 'effect/Layer'
import * as P from 'effect/Predicate'
import * as Ref from 'effect/Ref'

export interface RecordedHttpRequest {
  readonly method: string
  readonly url: string
  readonly raw: HttpClientRequest.HttpClientRequest
}

export interface RecordingHttpResponse {
  readonly status: number
  readonly body?: unknown
  readonly headers?: Headers
}

interface MutableResponseInit {
  status: number
  headers?: Headers
}

const toWebResponse = (response: RecordingHttpResponse): Response => {
  const init: MutableResponseInit = { status: response.status }

  if (response.headers !== undefined) {
    init.headers = response.headers
  }

  if (response.status === 204 || response.body === undefined) {
    return new Response(null, init)
  }

  // A caller-supplied `headers` signals the body is already wire-ready text (e.g. XML, or
  // a pre-serialized JSON string paired with an explicit content-type); otherwise JSON-encode it.
  return P.isString(response.body) && response.headers !== undefined
    ? new Response(response.body, init)
    : Response.json(response.body, init)
}

export const makeRecordingHttpClient = Effect.fn('integrationHttp.makeRecordingHttpClient')(function* (
  respond: (
    method: string,
    url: URL,
    request: HttpClientRequest.HttpClientRequest
  ) => RecordingHttpResponse | Effect.Effect<RecordingHttpResponse>
) {
  const requests = yield* Ref.make<ReadonlyArray<RecordedHttpRequest>>([])

  const client = HttpClient.make((request, url) =>
    Ref.update(requests, (records) => [...records, { method: request.method, url: url.toString(), raw: request }]).pipe(
      Effect.flatMap(() => {
        const response = respond(request.method, url, request)
        return Effect.isEffect(response) ? response : Effect.succeed(response)
      }),
      Effect.map((response) => HttpClientResponse.fromWeb(request, toWebResponse(response)))
    )
  )

  return { layer: Layer.succeed(HttpClient.HttpClient, client), requests }
})
