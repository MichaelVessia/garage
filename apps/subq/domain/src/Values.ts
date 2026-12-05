import * as Schema from 'effect/Schema'

export const Notes = Schema.String.pipe(Schema.brand('Notes'))

export type Notes = typeof Notes.Type
export const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand('Count'))

export type Count = typeof Count.Type

export const DaysBetween = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).pipe(Schema.brand('DaysBetween'))

export type DaysBetween = typeof DaysBetween.Type

export const DayOfWeek = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })).pipe(Schema.brand('DayOfWeek'))

export type DayOfWeek = typeof DayOfWeek.Type
export const MedicationCompound = Schema.Literals([
  'Semaglutide',
  'Tirzepatide',
  'Retatrutide',
  'Liraglutide',
  'Dulaglutide',
] as const)

export type MedicationCompound = typeof MedicationCompound.Type

export const Supplier = Schema.NonEmptyString.pipe(Schema.brand('Supplier'))

export type Supplier = typeof Supplier.Type

export const DoseMg = Schema.Finite.check(Schema.isGreaterThan(0)).pipe(Schema.brand('DoseMg'))

export type DoseMg = typeof DoseMg.Type
export const LBS_PER_KG = 2.20462

export const lbsToKg = (lbs: number): number => lbs / LBS_PER_KG

export const kgToLbs = (kg: number): number => kg * LBS_PER_KG
export const WeightLbs = Schema.Finite.check(Schema.isGreaterThan(0)).pipe(Schema.brand('WeightLbs'))

export type WeightLbs = typeof WeightLbs.Type
export const WeightRateOfChange = Schema.Finite.pipe(Schema.brand('WeightRateOfChange'))

export type WeightRateOfChange = typeof WeightRateOfChange.Type
export const InjectionSite = Schema.NonEmptyString.pipe(Schema.brand('InjectionSite'))

export type InjectionSite = typeof InjectionSite.Type

export const InjectionsPerWeek = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).pipe(
  Schema.brand('InjectionsPerWeek')
)

export type InjectionsPerWeek = typeof InjectionsPerWeek.Type
export const ScheduleName = Schema.NonEmptyString.pipe(Schema.brand('ScheduleName'))

export type ScheduleName = typeof ScheduleName.Type

export const Frequency = Schema.Literals(['daily', 'every_3_days', 'weekly', 'every_2_weeks', 'monthly'] as const)

export type Frequency = typeof Frequency.Type

export const PhaseOrder = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand('PhaseOrder'))

export type PhaseOrder = typeof PhaseOrder.Type

export const PhaseDurationDays = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand('PhaseDurationDays'))

export type PhaseDurationDays = typeof PhaseDurationDays.Type
export const PaceStatus = Schema.Literals(['on_track', 'ahead', 'behind', 'not_losing'] as const)

export type PaceStatus = typeof PaceStatus.Type

export const PercentComplete = Schema.Finite.pipe(Schema.brand('PercentComplete'))

export type PercentComplete = typeof PercentComplete.Type

export const WeightUnit = Schema.Literals(['lbs', 'kg'])
export type WeightUnit = typeof WeightUnit.Type
