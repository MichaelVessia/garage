import * as Schema from 'effect/Schema'

export class WebviewIncompatible extends Schema.TaggedError<WebviewIncompatible, { readonly brand: unique symbol }>()(
  'WebviewIncompatible',
  {
    findings: Schema.Array(Schema.String),
  }
) {}

export class PreflightFailed extends Schema.TaggedError<PreflightFailed, { readonly brand: unique symbol }>()(
  'PreflightFailed',
  {
    check: Schema.String,
    message: Schema.String,
  }
) {}
