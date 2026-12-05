import * as Arr from 'effect/Array'
import * as Option from 'effect/Option'

import { DoseMg } from './Values.ts'
import type { MedicationCompound } from './Values.ts'

export interface MedicationVocabularyEntry {
  readonly compound: MedicationCompound
  readonly suggestedDoseMg: ReadonlyArray<DoseMg>
}

const MedicationVocabularyEntries: ReadonlyArray<MedicationVocabularyEntry> = [
  {
    compound: 'Semaglutide',
    suggestedDoseMg: Arr.map([0.25, 0.5, 1, 1.7, 2, 2.4], (dose) => DoseMg.make(dose)),
  },
  {
    compound: 'Tirzepatide',
    suggestedDoseMg: Arr.map([2.5, 5, 7.5, 10, 12.5, 15], (dose) => DoseMg.make(dose)),
  },
  {
    compound: 'Retatrutide',
    suggestedDoseMg: Arr.map([1, 2, 4, 8, 12], (dose) => DoseMg.make(dose)),
  },
  {
    compound: 'Liraglutide',
    suggestedDoseMg: Arr.map([0.6, 1.2, 1.8, 2.4, 3], (dose) => DoseMg.make(dose)),
  },
  {
    compound: 'Dulaglutide',
    suggestedDoseMg: Arr.map([0.75, 1.5, 3, 4.5], (dose) => DoseMg.make(dose)),
  },
]

export const listMedicationCompounds = (): ReadonlyArray<MedicationCompound> =>
  Arr.map(MedicationVocabularyEntries, (entry) => entry.compound)

export const suggestedDoseMgForCompound = (compound: MedicationCompound): ReadonlyArray<DoseMg> => {
  const entry = Arr.findFirst(MedicationVocabularyEntries, (candidate) => candidate.compound === compound)

  return Option.match(entry, {
    onNone: () => [],
    onSome: (found) => found.suggestedDoseMg,
  })
}

export const listDefaultInjectionSites = (): ReadonlyArray<string> => Arr.map(SITE_ROTATION, (site) => site)

export const SITE_ROTATION = [
  'Left abdomen',
  'Right abdomen',
  'Left thigh',
  'Right thigh',
  'Left upper arm',
  'Right upper arm',
] as const

export type InjectionSiteRotation = (typeof SITE_ROTATION)[number]

const isValidSite = (site: string): site is InjectionSiteRotation =>
  Arr.some(SITE_ROTATION, (rotationSite) => rotationSite === site)

export const getNextSite = (lastSite: Option.Option<string>): InjectionSiteRotation => {
  const [defaultSite] = SITE_ROTATION

  return Option.match(lastSite, {
    onNone: () => defaultSite,
    onSome: (site) => {
      if (!isValidSite(site)) {
        return defaultSite
      }

      const currentIndex = SITE_ROTATION.indexOf(site)

      return SITE_ROTATION[(currentIndex + 1) % SITE_ROTATION.length] ?? defaultSite
    },
  })
}
