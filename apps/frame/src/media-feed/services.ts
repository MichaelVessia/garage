import * as Arr from 'effect/Array'
import * as Config from 'effect/Config'
import * as Context from 'effect/Context'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Function from 'effect/Function'
import * as HttpClient from 'effect/http/HttpClient'
import * as HttpClientRequest from 'effect/http/HttpClientRequest'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'
import * as Str from 'effect/String'

import type { ReadyTitle, ReadyToWatch } from '#shared'

import {
  galleryCache,
  galleryClient,
  galleryOrigin,
  galleryTimeout,
  getGalleryImage,
} from '../integration-http/gallery.js'
import type { GalleryError, GalleryImage } from '../integration-http/gallery.js'
import { SeerrTimeout, TmdbTimeout } from '../upstream-timeouts.js'

const AVAILABLE = 5
const FEED_SIZE = 5
const REQUESTS_PATH = '/api/v1/request?take=24&filter=available&sort=modified&sortDirection=desc'

const Requests = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      type: Schema.Literals(['movie', 'tv']),
      updatedAt: Schema.DateTimeUtcFromString,
      availableAt: Schema.DateTimeUtcFromString.pipe(Schema.NullOr, Schema.optional),
      is4k: Schema.Boolean,
      media: Schema.Struct({ tmdbId: Schema.Int, status: Schema.Int, status4k: Schema.Int }),
    })
  ),
})

const Details = Schema.Struct({
  title: Schema.optional(Schema.NonEmptyString),
  name: Schema.optional(Schema.NonEmptyString),
  releaseDate: Schema.optional(Schema.String),
  firstAirDate: Schema.optional(Schema.String),
  posterPath: Schema.String.pipe(Schema.NullOr, Schema.optional),
})

const PosterPath = Schema.String.check(Schema.isPattern(/^\/[a-z0-9_-]+\.jpg$/iu))

const isPosterPath = Schema.is(PosterPath)

const releaseYear = (date: Option.Option<string>) =>
  date.pipe(
    Option.filter((value) => /^\d{4}-\d{2}-\d{2}$/u.test(value)),
    Option.map((value) => Number(Str.slice(0, 4)(value))),
    Option.getOrNull
  )

interface FeedEntry {
  readonly title: ReadyTitle
  readonly poster: Option.Option<string>
}

export class ReadyMediaFeed extends Context.Service<
  ReadyMediaFeed,
  {
    readonly titles: Effect.Effect<ReadyToWatch, GalleryError>
    readonly poster: (id: string) => Effect.Effect<Option.Option<GalleryImage>, GalleryError>
  }
>()('@garage/frame/media-feed/services/ReadyMediaFeed') {
  public static readonly make = Effect.gen(function* () {
    const origin = yield* galleryOrigin('SEERR_URL')
    const key = yield* Config.Redacted('SEERR_API_KEY').pipe(Config.option)
    if (Option.isNone(origin) || Option.isNone(key)) {
      return ReadyMediaFeed.of({
        titles: Effect.succeed([]).pipe(Effect.withSpan('frame.seerr.titles')),
        poster: () => Effect.succeedNone.pipe(Effect.withSpan('frame.seerr.poster')),
      })
    }

    const client = yield* HttpClient.HttpClient
    const seerrTimeout = yield* SeerrTimeout
    const tmdbTimeout = yield* TmdbTimeout
    const http = galleryClient({ client, baseUrl: origin.value, secret: key.value })
    const download = Effect.gen(function* () {
      const { results } = yield* http.get(REQUESTS_PATH, Requests)
      const available = Function.pipe(
        results,
        Arr.filter(({ is4k, media }) => (is4k ? media.status4k : media.status) === AVAILABLE && media.tmdbId > 0),
        Arr.map(({ type, media, availableAt, updatedAt }) => ({
          id: `${type}-${media.tmdbId}`,
          type,
          detailPath: `/api/v1/${type}/${media.tmdbId}`,
          availableAt: availableAt ?? updatedAt,
        }))
      ).sort((left, right) => DateTime.toEpochMillis(right.availableAt) - DateTime.toEpochMillis(left.availableAt))
      const unique = Arr.take(
        Arr.dedupeWith(available, (left, right) => left.id === right.id),
        FEED_SIZE
      )

      const entries = yield* Effect.forEach(
        unique,
        (entry) =>
          http.get(entry.detailPath, Details).pipe(
            Effect.map((detail): Option.Option<FeedEntry> => {
              const title = entry.type === 'movie' ? detail.title : detail.name
              if (title === undefined) {
                return Option.none()
              }

              const poster = Option.liftPredicate(isPosterPath)(detail.posterPath)
              return Option.some({
                title: {
                  id: entry.id,
                  title,
                  type: entry.type,
                  year: releaseYear(
                    Option.fromUndefinedOr(entry.type === 'movie' ? detail.releaseDate : detail.firstAirDate)
                  ),
                  availableAt: entry.availableAt,
                  hasPoster: Option.isSome(poster),
                },
                poster,
              })
            })
          ),
        { concurrency: 3 }
      )

      return Arr.getSomes(entries)
    })
    const feed = yield* galleryCache(download.pipe(galleryTimeout(seerrTimeout)), '5 minutes')

    return ReadyMediaFeed.of({
      titles: feed.read.pipe(Effect.map(Arr.map(({ title }) => title)), Effect.withSpan('frame.seerr.titles')),
      poster: (id) =>
        feed.read.pipe(
          Effect.flatMap((entries) =>
            Arr.findFirst(entries, ({ title }) => title.id === id).pipe(
              Option.flatMap(({ poster }) => poster),
              Option.match({
                onNone: () => Effect.succeedNone,
                onSome: (path) =>
                  getGalleryImage({
                    client,
                    request: HttpClientRequest.get(`https://image.tmdb.org/t/p/w185${path}`),
                  }).pipe(galleryTimeout(tmdbTimeout), Effect.asSome),
              })
            )
          ),
          Effect.withSpan('frame.seerr.poster')
        ),
    })
  })

  public static readonly layer = Layer.effect(this, this.make)
}
