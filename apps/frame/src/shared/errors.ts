import * as Schema from 'effect/Schema'

const UpstreamSource = Schema.Literals(['calendar', 'home-assistant', 'logbook', 'immich', 'seerr'])

export type UpstreamSource = typeof UpstreamSource.Type

export class MediaActionRejected extends Schema.TaggedError<MediaActionRejected, { readonly brand: unique symbol }>()(
  'MediaActionRejected',
  {
    message: Schema.String,
  }
) {}

export class UpstreamUnavailable extends Schema.TaggedError<UpstreamUnavailable, { readonly brand: unique symbol }>()(
  'UpstreamUnavailable',
  {
    source: UpstreamSource,
    message: Schema.String,
  }
) {}
