import * as Schema from 'effect/Schema'

type BaseFields<Code extends string> = Readonly<{
  code: Schema.Literal<Code>
  message: Schema.String
  fix: Schema.String
}>

type CauseFields<Code extends string> = BaseFields<Code> & Readonly<{ cause: Schema.optional<Schema.Defect> }>

type HttpErrorFields<Code extends string> = BaseFields<Code> & Readonly<{ status: Schema.Int }>

export const envMissingFields = <const Code extends string>(code: Code): BaseFields<Code> => ({
  code: Schema.Literal(code),
  message: Schema.String,
  fix: Schema.String,
})

export const unreachableFields = <const Code extends string>(code: Code): CauseFields<Code> => ({
  code: Schema.Literal(code),
  message: Schema.String,
  fix: Schema.String,
  cause: Schema.optional(Schema.Defect()),
})

export const httpErrorFields = <const Code extends string>(code: Code): HttpErrorFields<Code> => ({
  code: Schema.Literal(code),
  message: Schema.String,
  fix: Schema.String,
  status: Schema.Int,
})

export const decodeErrorFields = <const Code extends string>(code: Code): CauseFields<Code> => ({
  code: Schema.Literal(code),
  message: Schema.String,
  fix: Schema.String,
  cause: Schema.optional(Schema.Defect()),
})

export interface ErrorFailure {
  readonly message: string
  readonly cause?: unknown
}

interface ErrorFactoryOptions<Ctor, Code extends string> {
  readonly error: Ctor
  readonly code: Code
  readonly fix: string
}

export const envMissingFactory =
  <const Code extends string, E extends { readonly code: Code }>({
    error: Ctor,
    code,
    fix,
  }: ErrorFactoryOptions<new (props: { code: Code; message: string; fix: string }) => E, Code>): ((
    variable: string
  ) => E) =>
  (variable) =>
    new Ctor({ code, message: `${variable} is not set`, fix })

export const unreachableFactory =
  <const Code extends string, E extends { readonly code: Code }>({
    error: Ctor,
    code,
    fix,
  }: ErrorFactoryOptions<new (props: { code: Code; message: string; fix: string; cause?: unknown }) => E, Code>): ((
    failure: ErrorFailure
  ) => E) =>
  ({ message, cause }) =>
    cause === undefined ? new Ctor({ code, message, fix }) : new Ctor({ code, message, fix, cause })

export const httpErrorFactory =
  <const Code extends string, E extends { readonly code: Code }>({
    error: Ctor,
    code,
    displayName,
    fix,
  }: ErrorFactoryOptions<new (props: { code: Code; message: string; fix: string; status: number }) => E, Code> & {
    readonly displayName: string
  }): ((status: number) => E) =>
  (status) =>
    new Ctor({ code, message: `${displayName} returned HTTP ${status}`, fix, status })

export const decodeErrorFactory =
  <const Code extends string, E extends { readonly code: Code }>({
    error: Ctor,
    code,
    fix,
  }: ErrorFactoryOptions<new (props: { code: Code; message: string; fix: string; cause?: unknown }) => E, Code>): ((
    failure: ErrorFailure
  ) => E) =>
  ({ message, cause }) =>
    cause === undefined ? new Ctor({ code, message, fix }) : new Ctor({ code, message, fix, cause })
