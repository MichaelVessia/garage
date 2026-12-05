import * as Effect from 'effect/Effect'
import * as Function from 'effect/Function'

export const toCommandResult: {
  <Fail>(
    onFailure: (props: { readonly message: string }) => Fail,
    message: string
  ): <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A | Fail, never, R>
  <A, E, R, Fail>(
    effect: Effect.Effect<A, E, R>,
    onFailure: (props: { readonly message: string }) => Fail,
    message: string
  ): Effect.Effect<A | Fail, never, R>
} = Function.dual(
  3,
  <A, E, R, Fail>(
    effect: Effect.Effect<A, E, R>,
    onFailure: (props: { readonly message: string }) => Fail,
    message: string
  ): Effect.Effect<A | Fail, never, R> =>
    effect.pipe(
      Effect.matchCause({
        onFailure: () => onFailure({ message }),
        onSuccess: (a) => a,
      })
    )
)
