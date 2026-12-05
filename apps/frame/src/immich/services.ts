import * as Arr from 'effect/Array'
import * as Config from 'effect/Config'
import * as Context from 'effect/Context'
import * as Effect from 'effect/Effect'
import * as HttpClient from 'effect/http/HttpClient'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'

import { PhotoId } from '#shared'

import {
  GalleryError,
  galleryCache,
  galleryClient,
  galleryOrigin,
  galleryTimeout,
} from '../integration-http/gallery.js'
import type { GalleryImage } from '../integration-http/gallery.js'
import { ImmichTimeout } from '../upstream-timeouts.js'

const AssetPage = Schema.Struct({
  assets: Schema.Struct({
    items: Schema.Array(Schema.Struct({ id: PhotoId, type: Schema.String })),
    nextPage: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[0-9]+$/u))),
  }),
})

export class ImmichFeed extends Context.Service<
  ImmichFeed,
  {
    readonly photos: Effect.Effect<ReadonlyArray<PhotoId>, GalleryError>
    readonly preview: (id: PhotoId) => Effect.Effect<Option.Option<GalleryImage>, GalleryError>
  }
>()('@garage/frame/immich/services/ImmichFeed') {
  public static readonly make = Effect.gen(function* () {
    const origin = yield* galleryOrigin('IMMICH_URL')
    const key = yield* Config.Redacted('IMMICH_API_KEY').pipe(Config.option)
    const albumId = yield* Config.schema(PhotoId, 'IMMICH_ALBUM_ID').pipe(Config.option)
    if (Option.isNone(origin) || Option.isNone(key) || Option.isNone(albumId)) {
      return ImmichFeed.of({
        photos: Effect.succeed([]).pipe(Effect.withSpan('frame.immich.photos')),
        preview: () => Effect.succeedNone.pipe(Effect.withSpan('frame.immich.preview')),
      })
    }

    const client = yield* HttpClient.HttpClient
    const timeout = yield* ImmichTimeout
    const withinTimeout = galleryTimeout(timeout)
    const http = galleryClient({ client, baseUrl: origin.value, secret: key.value })
    const download = Effect.gen(function* () {
      const photos: Array<PhotoId> = []
      let page = 1
      while (true) {
        const { assets } = yield* http.post(
          '/api/search/metadata',
          { albumIds: [albumId.value], type: 'IMAGE', page, size: 1000 },
          AssetPage
        )

        for (const asset of assets.items) {
          if (asset.type === 'IMAGE') {
            photos.push(asset.id)
          }
        }

        if (assets.nextPage === null) {
          return Arr.dedupe(photos)
        }
        if (Number(assets.nextPage) !== page + 1 || page >= 100) {
          return yield* GalleryError.make({ code: 'GALLERY_DECODE_ERROR' })
        }
        page += 1
      }
    })
    const album = yield* galleryCache(download.pipe(withinTimeout), '15 minutes')

    return ImmichFeed.of({
      photos: album.read.pipe(Effect.withSpan('frame.immich.photos')),
      preview: (id) =>
        album.read.pipe(
          Effect.flatMap((ids) =>
            Arr.contains(ids, id)
              ? http.preview(`/api/assets/${id}/thumbnail?size=preview`).pipe(withinTimeout, Effect.asSome)
              : Effect.succeedNone
          ),
          Effect.withSpan('frame.immich.preview')
        ),
    })
  })

  public static readonly layer = Layer.effect(this, this.make)
}
