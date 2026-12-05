import * as Function from 'effect/Function'
import * as Option from 'effect/Option'
import * as Str from 'effect/String'

type OpenForm<M extends { readonly form: unknown }> = NonNullable<M['form']> & object

export const withForm: {
  <M extends { readonly form: unknown }>(patch: (form: OpenForm<M>) => Partial<OpenForm<M>>): (model: M) => M
  <M extends { readonly form: unknown }>(model: M, patch: (form: OpenForm<M>) => Partial<OpenForm<M>>): M
} = Function.dual(
  2,
  <M extends { readonly form: unknown }>(model: M, patch: (form: OpenForm<M>) => Partial<OpenForm<M>>): M => {
    if (model.form === null || model.form === undefined) {
      return model
    }

    return { ...model, form: { ...model.form, ...patch(model.form) } }
  }
)

export const optionalText = (input: string): Option.Option<string> => {
  const value = Str.trim(input)
  return value === '' ? Option.none() : Option.some(value)
}
