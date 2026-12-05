import * as Schema from 'effect/Schema'

export class MissingRoot extends Schema.TaggedError<MissingRoot, { readonly brand: unique symbol }>()(
  'MissingRoot',
  {}
) {}
