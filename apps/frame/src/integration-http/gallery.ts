import * as Arr from 'effect/Array'
import * as Cache from 'effect/Cache'
import * as Config from 'effect/Config'
import * as Duration from 'effect/Duration'
import * as Effect from 'effect/Effect'
import * as Exit from 'effect/Exit'
import * as FetchHttpClient from 'effect/http/FetchHttpClient'
import type * as HttpClient from 'effect/http/HttpClient'
import * as HttpClientRequest from 'effect/http/HttpClientRequest'
import * as HttpClientResponse from 'effect/http/HttpClientResponse'
import * as Option from 'effect/Option'
import * as Redacted from 'effect/Redacted'
import * as Ref from 'effect/Ref'
import * as Schema from 'effect/Schema'
import * as Stream from 'effect/Stream'
import * as Str from 'effect/String'

import { jsonClient } from './http.js'

export class GalleryError extends Schema.TaggedError<GalleryError, { readonly brand: unique symbol }>()(
  'GalleryError',
  {
    code: Schema.Literals(['GALLERY_HTTP_ERROR', 'GALLERY_UNREACHABLE', 'GALLERY_DECODE_ERROR']),
  }
) {}

const unreachable = () => GalleryError.make({ code: 'GALLERY_UNREACHABLE' })

const invalidData = () => GalleryError.make({ code: 'GALLERY_DECODE_ERROR' })

const API_KEY = 'x-api-key'

const Origin = Schema.String.check(Schema.isPattern(/^https?:\/\/(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?\/?$/iu))

export const galleryOrigin = (name: string) => Config.schema(Origin, name).pipe(Config.option)

const galleryRequest = <A>(request: Effect.Effect<A, GalleryError>) =>
  request.pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: 'manual' }),
    Effect.withTracerEnabled(false)
  )

export const galleryTimeout = (duration: Duration.Duration) =>
  Effect.timeoutOrElse({ duration, orElse: () => Effect.fail(unreachable()) })

export const galleryClient = ({
  client,
  baseUrl,
  secret,
}: {
  client: HttpClient.HttpClient
  baseUrl: string
  secret: Redacted.Redacted
}) => {
  const applyAuth = HttpClientRequest.setHeader(API_KEY, Redacted.value(secret))
  const json = jsonClient({
    client,
    baseUrl,
    applyAuth,
    errors: {
      unreachable,
      httpError: () => GalleryError.make({ code: 'GALLERY_HTTP_ERROR' }),
      decodeError: invalidData,
    },
  })

  return {
    get: <A, I, RE>(path: string, schema: Schema.Codec<A, I, never, RE>) => galleryRequest(json.getJson(path, schema)),
    post: <A, I, RE>(path: string, body: unknown, schema: Schema.Codec<A, I, never, RE>) =>
      galleryRequest(
        json
          .execute(
            HttpClientRequest.post(new URL(path, baseUrl)).pipe(HttpClientRequest.bodyJsonUnsafe(body), applyAuth)
          )
          .pipe(
            Effect.flatMap((response) =>
              HttpClientResponse.schemaBodyJson(schema)(response).pipe(Effect.mapError(invalidData))
            )
          )
      ),
    preview: (path: string) =>
      getGalleryImage({ client, request: HttpClientRequest.get(new URL(path, baseUrl)).pipe(applyAuth) }),
  }
}

export interface GalleryImage {
  readonly bytes: Uint8Array
  readonly contentType: string
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
const MAX_IMAGE_BYTES = 2 * 1024 * 1024

export const getGalleryImage = ({
  client,
  request,
}: {
  client: HttpClient.HttpClient
  request: HttpClientRequest.HttpClientRequest
}) =>
  galleryRequest(
    Effect.gen(function* () {
      const response = yield* client.execute(request).pipe(Effect.mapError(unreachable))
      const contentType = Str.toLowerCase(Str.trim(Str.split(response.headers['content-type'] ?? '', ';')[0]))
      if (response.status !== 200 || !Arr.contains(IMAGE_TYPES, contentType)) {
        return yield* invalidData()
      }

      const image = yield* response.stream.pipe(
        Stream.runFoldEffect(
          () => ({ chunks: new Array<Uint8Array>(), length: 0 }),
          (image, chunk) => {
            const length = image.length + chunk.byteLength
            if (length > MAX_IMAGE_BYTES) {
              return Effect.fail(invalidData())
            }

            image.chunks.push(chunk)
            return Effect.succeed({ chunks: image.chunks, length })
          }
        ),
        Effect.mapError(invalidData)
      )
      const bytes = new Uint8Array(image.length)
      let offset = 0
      for (const chunk of image.chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }

      return { bytes, contentType }
    })
  )

export const galleryCache = Effect.fnUntraced(function* <A>(
  download: Effect.Effect<A, GalleryError>,
  ttl: Duration.Input
) {
  const lastGood = yield* Ref.make(Option.none<A>())
  // Each feed constructs this cache in its service layer.
  // oxlint-disable-next-line effect/noPerCallCacheConstruction -- Feed layers call this constructor once.
  const cache = yield* Cache.makeWith(
    (_key: 'feed') => download.pipe(Effect.tap((value) => Ref.set(lastGood, Option.some(value)))),
    {
      capacity: 1,
      timeToLive: (exit) => (Exit.isSuccess(exit) ? ttl : Duration.seconds(30)),
    }
  )

  const read = Cache.get(cache, 'feed').pipe(
    Effect.catchTag('GalleryError', (error) =>
      Ref.get(lastGood).pipe(Effect.flatMap(Option.match({ onNone: () => Effect.fail(error), onSome: Effect.succeed })))
    )
  )

  return { read }
})
