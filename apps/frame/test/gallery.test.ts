import { assert, describe, it } from '@effect/vitest'
import * as Arr from 'effect/Array'
import * as ConfigProvider from 'effect/ConfigProvider'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Fiber from 'effect/Fiber'
import * as HttpClient from 'effect/http/HttpClient'
import * as HttpClientResponse from 'effect/http/HttpClientResponse'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as P from 'effect/Predicate'
import * as TestClock from 'effect/testing/TestClock'

import { ImmichFeed } from '../src/immich/services.js'
import { ReadyMediaFeed } from '../src/media-feed/services.js'
import { album, galleryConfig, galleryResponse, otherPhoto, photo, unlistedPhoto, video } from './fixtures/gallery.js'

const configured = ConfigProvider.layer(ConfigProvider.fromUnknown(galleryConfig))

describe('gallery adapters', () => {
  it.effect('disables either feed when its credentials are omitted', () =>
    Effect.gen(function* () {
      const upstream = HttpClient.make(() => Effect.die('The disabled feed called an upstream'))
      const config = ConfigProvider.layer(
        ConfigProvider.fromUnknown({
          IMMICH_URL: galleryConfig.IMMICH_URL,
          SEERR_URL: galleryConfig.SEERR_URL,
        })
      )
      const dependencies = Layer.merge(config, Layer.succeed(HttpClient.HttpClient, upstream))
      const immich = yield* ImmichFeed.make.pipe(Effect.provide(dependencies))
      const readyMedia = yield* ReadyMediaFeed.make.pipe(Effect.provide(dependencies))

      const photos = yield* immich.photos
      assert.deepStrictEqual(photos, [])
      const titles = yield* readyMedia.titles
      assert.deepStrictEqual(titles, [])
      const photoPreview = yield* immich.preview(photo)
      assert.isTrue(Option.isNone(photoPreview))
      const moviePoster = yield* readyMedia.poster('movie-101')
      assert.isTrue(Option.isNone(moviePoster))
    })
  )

  it.effect('loads only images from each album page and keeps the last good list on timeout', () =>
    Effect.gen(function* () {
      let pages = 0
      let offline = false
      const upstream = HttpClient.make((request, url) =>
        Effect.gen(function* () {
          assert.strictEqual(request.headers['x-api-key'], galleryConfig.IMMICH_API_KEY)
          const body = request.body
          if (url.pathname === '/api/search/metadata' && P.isTagged(body, 'Uint8Array')) {
            assert.strictEqual(request.method, 'POST')
            assert.include(new TextDecoder().decode(body.body), `"albumIds":["${album}"]`)
            assert.include(new TextDecoder().decode(body.body), '"type":"IMAGE"')
            pages += 1
            if (offline) {
              return yield* Effect.never
            }
            const response = galleryResponse({ url, page: pages })
            if (Option.isSome(response)) {
              return HttpClientResponse.fromWeb(request, response.value)
            }
          }

          assert.strictEqual(url.search, '?size=preview')
          const response = galleryResponse({ url })
          if (Option.isNone(response)) {
            assert.fail('The adapter requested a photo outside the album')
          }
          return HttpClientResponse.fromWeb(request, response.value)
        })
      )
      const feed = yield* ImmichFeed.make.pipe(
        Effect.provide(Layer.merge(configured, Layer.succeed(HttpClient.HttpClient, upstream)))
      )

      const photos = yield* feed.photos
      assert.deepStrictEqual(photos, [photo, otherPhoto])
      const cachedPhotos = yield* feed.photos
      assert.deepStrictEqual(cachedPhotos, [photo, otherPhoto])
      assert.strictEqual(pages, 2)
      const videoPreview = yield* feed.preview(video)
      assert.isTrue(Option.isNone(videoPreview))
      const unlistedPreview = yield* feed.preview(unlistedPhoto)
      assert.isTrue(Option.isNone(unlistedPreview))
      const photoPreview = yield* feed.preview(photo)
      const preview = Option.getOrThrow(photoPreview)
      assert.strictEqual(preview.contentType, 'image/jpeg')
      assert.strictEqual(new TextDecoder().decode(preview.bytes), 'preview')

      offline = true
      yield* TestClock.adjust('16 minutes')
      const refresh = yield* feed.photos.pipe(Effect.forkChild)
      yield* TestClock.adjust('10 seconds')
      const lastGoodPhotos = yield* Fiber.join(refresh)
      assert.deepStrictEqual(lastGoodPhotos, [photo, otherPhoto])
      assert.strictEqual(pages, 3)
    })
  )

  it.effect('serves the five newest available titles, merges duplicates, and proxies only known posters', () =>
    Effect.gen(function* () {
      let requests = 0
      let offline = false
      let oversized = false
      const details: Array<string> = []
      const upstream = HttpClient.make((request, url) =>
        Effect.gen(function* () {
          if (url.hostname === 'image.tmdb.org') {
            assert.isUndefined(request.headers['x-api-key'])
            if (oversized) {
              return HttpClientResponse.fromWeb(
                request,
                new Response(new Uint8Array(2 * 1024 * 1024 + 1), {
                  headers: { 'content-type': 'image/jpeg' },
                })
              )
            }
          } else {
            assert.strictEqual(request.headers['x-api-key'], galleryConfig.SEERR_API_KEY)
            if (url.pathname === '/api/v1/request') {
              assert.strictEqual(url.searchParams.get('filter'), 'available')
              assert.strictEqual(url.searchParams.get('sort'), 'modified')
              requests += 1
              if (offline) {
                return yield* Effect.never
              }
            } else {
              details.push(url.pathname)
            }
          }

          const response = galleryResponse({ url })
          if (Option.isNone(response)) {
            assert.fail('The adapter requested unexpected media')
          }
          return HttpClientResponse.fromWeb(request, response.value)
        })
      )
      const feed = yield* ReadyMediaFeed.make.pipe(
        Effect.provide(Layer.merge(configured, Layer.succeed(HttpClient.HttpClient, upstream)))
      )

      const titles = yield* feed.titles
      assert.deepStrictEqual(
        Arr.map(titles, ({ id }) => id),
        ['movie-101', 'tv-102', 'movie-103', 'movie-104', 'movie-105']
      )
      assert.lengthOf(details, 5)
      const first = titles[0]
      if (first === undefined) {
        assert.fail('An available movie is missing')
      }
      assert.strictEqual(first.year, 2024)
      assert.strictEqual(DateTime.formatIso(first.availableAt), '2026-11-24T13:00:00.000Z')
      assert.isFalse(titles[1]?.hasPoster)
      const seriesPoster = yield* feed.poster('tv-102')
      assert.isTrue(Option.isNone(seriesPoster))
      const unknownPoster = yield* feed.poster('movie-999')
      assert.isTrue(Option.isNone(unknownPoster))
      const moviePoster = yield* feed.poster('movie-101')
      const poster = Option.getOrThrow(moviePoster)
      assert.strictEqual(new TextDecoder().decode(poster.bytes), 'poster')
      assert.strictEqual(requests, 1)

      oversized = true
      const failure = yield* Effect.flip(feed.poster('movie-101'))
      assert.strictEqual(failure.code, 'GALLERY_DECODE_ERROR')

      offline = true
      yield* TestClock.adjust('6 minutes')
      const refresh = yield* feed.titles.pipe(Effect.forkChild)
      yield* TestClock.adjust('10 seconds')
      const lastGoodTitles = yield* Fiber.join(refresh)
      assert.deepStrictEqual(lastGoodTitles, titles)
      assert.strictEqual(requests, 2)
    })
  )
})
