import * as Schema from 'effect/Schema'

export class MissingRoot extends Schema.TaggedError<MissingRoot, { readonly brand: unique symbol }>()(
  'MissingRoot',
  {}
) {}

export class BrowserDownloadError extends Schema.TaggedError<BrowserDownloadError, { readonly brand: unique symbol }>()(
  'BrowserDownloadError',
  {
    message: Schema.String,
  }
) {}
