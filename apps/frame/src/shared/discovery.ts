import * as Schema from 'effect/Schema'

export const PhotoId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu)
).pipe(Schema.brand('PhotoId'))

export type PhotoId = typeof PhotoId.Type

export const AmbientPhotos = Schema.Array(PhotoId)

export const ReadyTitle = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  type: Schema.Literals(['movie', 'tv']),
  year: Schema.NullOr(Schema.Int),
  availableAt: Schema.DateTimeUtc,
  hasPoster: Schema.Boolean,
})

export type ReadyTitle = typeof ReadyTitle.Type

export const ReadyToWatch = Schema.Array(ReadyTitle)

export type ReadyToWatch = typeof ReadyToWatch.Type

export const ambientPhotoPath = '/api/immich/photo/'

export const readyPosterPath = '/api/media-feed/poster/'
