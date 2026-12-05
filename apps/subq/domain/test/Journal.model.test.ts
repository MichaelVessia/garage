import { Story } from '@alchemy.run/domain/Story'
import type { Step } from '@alchemy.run/domain/Story'
import { assert, it } from '@effect/vitest'
import * as Arr from 'effect/Array'
import * as DateTime from 'effect/DateTime'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Rec from 'effect/Record'
import * as Schema from 'effect/Schema'

import { owner } from '../src/Actor.ts'
import { CalendarDate, IanaTimezone } from '../src/Calendar.ts'
import { CurrentActor } from '../src/CurrentActor.context.ts'
import { JournalSnapshotJson } from '../src/ExportFormat.ts'
import type { JournalSnapshot } from '../src/ExportFormat.ts'
import { ActivateSchedule, ScheduleActivated } from '../src/Journal/ActivateSchedule.command.ts'
import { CompleteGoal, GoalCompleted } from '../src/Journal/CompleteGoal.command.ts'
import { CorrectInjection, InjectionCorrected } from '../src/Journal/CorrectInjection.command.ts'
import { CorrectWeight, WeightCorrected } from '../src/Journal/CorrectWeight.command.ts'
import { CreateSchedule, ScheduleCreated } from '../src/Journal/CreateSchedule.command.ts'
import { DeactivateSchedule, ScheduleDeactivated } from '../src/Journal/DeactivateSchedule.command.ts'
import { GoalAlreadyCompleted } from '../src/Journal/GoalAlreadyCompleted.rejection.ts'
import { GoalAlreadyExists } from '../src/Journal/GoalAlreadyExists.rejection.ts'
import { GoalNotFound } from '../src/Journal/GoalNotFound.rejection.ts'
import { ImportJournal, JournalImported } from '../src/Journal/ImportJournal.command.ts'
import { InjectionAlreadyExists } from '../src/Journal/InjectionAlreadyExists.rejection.ts'
import { InjectionHistory } from '../src/Journal/InjectionHistory.view.ts'
import { InjectionNotFound } from '../src/Journal/InjectionNotFound.rejection.ts'
import { Journal } from '../src/Journal/Journal.aggregate.ts'
import {
  GoalId,
  InjectionId,
  PERSONAL_JOURNAL_ID,
  ScheduleId,
  SchedulePhaseId,
  WeightId,
} from '../src/Journal/Journal.id.ts'
import { JournalProfile } from '../src/Journal/JournalProfile.view.ts'
import type { Goal, InjectionEntry, Schedule, WeightEntry } from '../src/Journal/JournalRecords.ts'
import type { JournalState } from '../src/Journal/JournalState.ts'
import { LogInjection, InjectionLogged } from '../src/Journal/LogInjection.command.ts'
import { RecordWeight, WeightRecorded } from '../src/Journal/RecordWeight.command.ts'
import { RemoveGoal, GoalRemoved } from '../src/Journal/RemoveGoal.command.ts'
import { RemoveInjection, InjectionRemoved } from '../src/Journal/RemoveInjection.command.ts'
import { RemoveSchedule, ScheduleRemoved } from '../src/Journal/RemoveSchedule.command.ts'
import { RemoveWeight, WeightRemoved } from '../src/Journal/RemoveWeight.command.ts'
import { ScheduleAlreadyExists } from '../src/Journal/ScheduleAlreadyExists.rejection.ts'
import { ScheduleNotFound } from '../src/Journal/ScheduleNotFound.rejection.ts'
import { SetGoal, GoalSet } from '../src/Journal/SetGoal.command.ts'
import { WeightAlreadyExists } from '../src/Journal/WeightAlreadyExists.rejection.ts'
import { WeightHistory } from '../src/Journal/WeightHistory.view.ts'
import { WeightNotFound } from '../src/Journal/WeightNotFound.rejection.ts'
import { Subq, SubqHandlers } from '../src/Subq.model.ts'
import { DoseMg, PhaseOrder, ScheduleName, WeightLbs } from '../src/Values.ts'

const story = Story.make(Subq, { layer: SubqHandlers })
const id = PERSONAL_JOURNAL_ID
const journal = Journal.ref(id)
const signedIn = Story.provide(CurrentActor, owner('owner@example.com'))
const start = DateTime.makeUnsafe('2025-01-01T00:00:00Z')
const startClock = Story.clock(start)
const timezone = IanaTimezone.make('UTC')
const Slot = Schema.Literals(['a', 'b', 'c'])
const Edit = Schema.Struct({
  kind: Schema.Literals(['weight', 'injection']),
  action: Schema.Literals(['add', 'correct', 'remove']),
  slot: Slot,
  amount: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 })),
})

function latest<Entry>(entries: Iterable<Entry>, time: (entry: Entry) => DateTime.Utc) {
  return (
    Array.from(entries)
      .sort((a, b) => DateTime.toEpochMillis(time(a)) - DateTime.toEpochMillis(time(b)))
      .at(-1) ?? null
  )
}

function checkSnapshot(steps: ReadonlyArray<Step>, expected: JournalState) {
  return Effect.gen(function* () {
    let profile: Pick<JournalSnapshot['data'], 'preferences' | 'schedules' | 'goals'> = {
      preferences: {},
      schedules: [],
      goals: [],
    }
    let weights: ReadonlyArray<WeightEntry> = []
    let injections: ReadonlyArray<InjectionEntry> = []
    yield* story(
      ...steps,
      Story.view(WeightHistory, id, (entries) => {
        weights = Rec.values(entries)
      }),
      Story.view(InjectionHistory, id, (entries) => {
        injections = Rec.values(entries)
      }),
      Story.view(JournalProfile, id, ({ preferences, schedules, goals }) => {
        profile = { preferences, schedules: Rec.values(schedules), goals: Rec.values(goals) }
      })
    )
    const text = yield* Schema.encodeEffect(JournalSnapshotJson)({
      version: '4.0.0',
      exportedAt: start,
      data: { ...profile, weights, injections },
    })
    const snapshot = yield* Schema.decodeEffect(JournalSnapshotJson)(text)
    yield* story(
      startClock,
      signedIn,
      Story.when(journal, ImportJournal.make({ snapshot })),
      Story.then(journal, JournalImported.make({ journal: expected })),
      Story.view(WeightHistory, id, (entries) => assert.deepEqual(entries, expected.weights)),
      Story.view(InjectionHistory, id, (entries) => assert.deepEqual(entries, expected.injections)),
      Story.view(JournalProfile, id, (value) =>
        assert.deepEqual(value, {
          preferences: expected.preferences,
          schedules: expected.schedules,
          goals: expected.goals,
          latestWeight: latest(Rec.values(expected.weights), (entry) => entry.recordedAt),
          lastInjection: latest(Rec.values(expected.injections), (entry) => entry.administeredAt),
          knownSites: [],
        })
      )
    )
  })
}

it.effect.prop(
  'matches the journal history maps after each edit and restores them from exported JSON',
  [Schema.Array(Edit).check(Schema.isMinLength(12), Schema.isMaxLength(30))],
  ([edits]) =>
    Effect.gen(function* () {
      const weights = new Map<WeightId, WeightEntry>()
      const injections = new Map<InjectionId, InjectionEntry>()
      const blank = { preferences: { timezone }, weights: [], injections: [], schedules: [], goals: [] }
      const steps: Array<Step> = [
        startClock,
        signedIn,
        Story.when(journal, ImportJournal.make({ snapshot: { version: '4.0.0', exportedAt: start, data: blank } })),
        Story.then(
          journal,
          JournalImported.make({
            journal: { ...blank, weights: {}, injections: {}, schedules: {}, goals: {} },
          })
        ),
      ]
      const starterEdits = [
        { kind: 'weight', action: 'add', slot: 'a', amount: 80 },
        { kind: 'injection', action: 'add', slot: 'a', amount: 5 },
      ] as const
      for (const [index, { kind, action, slot, amount }] of [...starterEdits, ...edits].entries()) {
        const now = DateTime.add(start, { minutes: index + 1 })
        steps.push(Story.clock(now))
        if (kind === 'weight') {
          const weightId = WeightId.make(slot)
          const previous = weights.get(weightId)
          const weightLbs = WeightLbs.make(100 + amount)
          const summary = () => ({ latestWeight: latest(weights.values(), (entry) => entry.recordedAt) })
          if (action === 'add') {
            steps.push(Story.when(journal, RecordWeight.make({ weightId, recordedAt: now, weightLbs })))
            if (previous === undefined) {
              const entry = { id: weightId, recordedAt: now, weightLbs, notes: null, createdAt: now, updatedAt: now }
              weights.set(weightId, entry)
              steps.push(Story.then(journal, WeightRecorded.make({ entry, ...summary() })))
            } else {
              steps.push(Story.rejected(WeightAlreadyExists.make({ weightId })))
            }
          } else {
            steps.push(
              Story.when(
                journal,
                action === 'correct'
                  ? CorrectWeight.make({ weightId, recordedAt: now, weightLbs })
                  : RemoveWeight.make({ weightId })
              )
            )
            if (previous === undefined) {
              steps.push(Story.rejected(WeightNotFound.make({ weightId })))
            } else if (action === 'correct') {
              const entry = { ...previous, recordedAt: now, weightLbs, updatedAt: now }
              weights.set(weightId, entry)
              steps.push(Story.then(journal, WeightCorrected.make({ entry, ...summary() })))
            } else {
              weights.delete(weightId)
              steps.push(Story.then(journal, WeightRemoved.make({ weightId, ...summary() })))
            }
          }
        } else {
          const injectionId = InjectionId.make(slot)
          const previous = injections.get(injectionId)
          const doseMg = DoseMg.make(amount / 10)
          const summary = () => ({
            lastInjection: latest(injections.values(), (entry) => entry.administeredAt),
            knownSites: [],
          })
          if (action === 'add') {
            const input = { administeredAt: now, compound: 'Semaglutide', doseMg } as const
            steps.push(Story.when(journal, LogInjection.make({ injectionId, ...input })))
            if (previous === undefined) {
              const entry = {
                ...input,
                id: injectionId,
                site: null,
                scheduleId: null,
                supplier: null,
                notes: null,
                createdAt: now,
                updatedAt: now,
              }
              injections.set(injectionId, entry)
              steps.push(Story.then(journal, InjectionLogged.make({ entry, ...summary() })))
            } else {
              steps.push(Story.rejected(InjectionAlreadyExists.make({ injectionId })))
            }
          } else {
            steps.push(
              Story.when(
                journal,
                action === 'correct'
                  ? CorrectInjection.make({ injectionId, administeredAt: now, doseMg })
                  : RemoveInjection.make({ injectionId })
              )
            )
            if (previous === undefined) {
              steps.push(Story.rejected(InjectionNotFound.make({ injectionId })))
            } else if (action === 'correct') {
              const entry = { ...previous, administeredAt: now, doseMg, updatedAt: now }
              injections.set(injectionId, entry)
              steps.push(Story.then(journal, InjectionCorrected.make({ entry, ...summary() })))
            } else {
              injections.delete(injectionId)
              steps.push(Story.then(journal, InjectionRemoved.make({ injectionId, ...summary() })))
            }
          }
        }
        const expectedWeights = Rec.fromEntries(weights)
        const expectedInjections = Rec.fromEntries(injections)
        steps.push(
          Story.view(WeightHistory, id, (entries) => assert.deepEqual(entries, expectedWeights)),
          Story.view(InjectionHistory, id, (entries) => assert.deepEqual(entries, expectedInjections))
        )
      }
      yield* checkSnapshot(steps, {
        preferences: { timezone },
        weights: Rec.fromEntries(weights),
        injections: Rec.fromEntries(injections),
        schedules: {},
        goals: {},
      })
    }),
  { timeout: 20_000, arbitrary: { runs: 50 } }
)

const ProfileEdit = Schema.Struct({
  action: Schema.Literals([
    'createSchedule',
    'activateSchedule',
    'deactivateSchedule',
    'removeSchedule',
    'setGoal',
    'completeGoal',
    'removeGoal',
  ]),
  slot: Slot,
})

it.effect.prop(
  'matches the active schedule and goal model after every command',
  [Schema.Array(ProfileEdit).check(Schema.isMinLength(12), Schema.isMaxLength(30))],
  ([edits]) => {
    const audit = { createdAt: start, updatedAt: start }
    const baseline = {
      id: WeightId.make('baseline'),
      weightLbs: WeightLbs.make(200),
      recordedAt: start,
      notes: null,
      ...audit,
    }
    const steps: Array<Step> = [
      startClock,
      signedIn,
      Story.when(
        journal,
        ImportJournal.make({
          snapshot: {
            version: '4.0.0',
            exportedAt: start,
            data: { preferences: { timezone }, weights: [], injections: [], schedules: [], goals: [] },
          },
        })
      ),
      Story.then(
        journal,
        JournalImported.make({
          journal: {
            preferences: { timezone },
            weights: {},
            injections: {},
            schedules: {},
            goals: {},
          },
        })
      ),
      Story.when(
        journal,
        RecordWeight.make({
          weightId: baseline.id,
          weightLbs: baseline.weightLbs,
          recordedAt: start,
        })
      ),
      Story.then(journal, WeightRecorded.make({ entry: baseline, latestWeight: baseline })),
    ]
    const schedules = new Map<ScheduleId, Schedule>()
    const goals = new Map<GoalId, Goal>()
    let activeSchedule = Option.none<Schedule>()
    let activeGoal = Option.none<Goal>()

    const activations = [
      { action: 'createSchedule', slot: 'a' },
      { action: 'createSchedule', slot: 'b' },
      { action: 'setGoal', slot: 'a' },
      { action: 'setGoal', slot: 'b' },
    ] as const
    for (const { action, slot } of [...activations, ...edits]) {
      const scheduleId = ScheduleId.make(slot)
      const goalId = GoalId.make(slot)
      const schedule = schedules.get(scheduleId)
      const goal = goals.get(goalId)
      switch (action) {
        case 'createSchedule':
        case 'activateSchedule': {
          const phase = {
            id: SchedulePhaseId.make(slot),
            order: PhaseOrder.make(1),
            durationDays: null,
            doseMg: DoseMg.make(1),
          }
          const input = {
            name: ScheduleName.make(slot),
            compound: 'Semaglutide',
            frequency: 'weekly',
            startDate: CalendarDate.make('2025-01-01'),
            phases: [phase],
            supplier: null,
            notes: null,
          } as const
          steps.push(
            Story.when(
              journal,
              action === 'createSchedule'
                ? CreateSchedule.make({ scheduleId, ...input })
                : ActivateSchedule.make({ scheduleId })
            )
          )
          if (action === 'createSchedule' && schedule !== undefined) {
            steps.push(Story.rejected(ScheduleAlreadyExists.make({ scheduleId })))
            break
          }
          if (action === 'activateSchedule' && schedule === undefined) {
            steps.push(Story.rejected(ScheduleNotFound.make({ scheduleId })))
            break
          }
          const next = {
            ...input,
            id: scheduleId,
            phases: [{ ...phase, ...audit }],
            ...audit,
            isActive: true,
          }
          const deactivated = activeSchedule.pipe(
            Option.filter((entry) => entry.id !== scheduleId),
            Option.map((entry) => ({ ...entry, isActive: false })),
            Option.getOrNull
          )
          if (deactivated !== null) {
            schedules.set(deactivated.id, deactivated)
          }
          schedules.set(scheduleId, next)
          activeSchedule = Option.some(next)
          steps.push(
            Story.then(
              journal,
              action === 'createSchedule'
                ? ScheduleCreated.make({ schedule: next, deactivated })
                : ScheduleActivated.make({ schedule: next, deactivated })
            )
          )
          break
        }
        case 'deactivateSchedule':
        case 'removeSchedule': {
          steps.push(
            Story.when(
              journal,
              action === 'deactivateSchedule'
                ? DeactivateSchedule.make({ scheduleId })
                : RemoveSchedule.make({ scheduleId })
            )
          )
          if (schedule === undefined) {
            steps.push(Story.rejected(ScheduleNotFound.make({ scheduleId })))
            break
          }
          if (Option.exists(activeSchedule, (entry) => entry.id === scheduleId)) {
            activeSchedule = Option.none()
          }
          if (action === 'removeSchedule') {
            schedules.delete(scheduleId)
            steps.push(
              Story.then(
                journal,
                ScheduleRemoved.make({
                  scheduleId,
                  unassignedInjectionIds: [],
                  updatedAt: start,
                  lastInjection: null,
                  knownSites: [],
                })
              )
            )
          } else {
            const next = { ...schedule, isActive: false }
            schedules.set(scheduleId, next)
            steps.push(Story.then(journal, ScheduleDeactivated.make({ schedule: next })))
          }
          break
        }
        case 'setGoal': {
          const goalWeightLbs = WeightLbs.make(180)
          steps.push(Story.when(journal, SetGoal.make({ goalId, goalWeightLbs })))
          if (goal !== undefined) {
            steps.push(Story.rejected(GoalAlreadyExists.make({ goalId })))
            break
          }
          const next = {
            id: goalId,
            goalWeightLbs,
            startingWeightLbs: baseline.weightLbs,
            startingDate: CalendarDate.make('2025-01-01'),
            targetDate: null,
            notes: null,
            isActive: true,
            completedAt: null,
            ...audit,
          }
          const deactivated = Option.getOrNull(Option.map(activeGoal, (entry) => ({ ...entry, isActive: false })))
          if (deactivated !== null) {
            goals.set(deactivated.id, deactivated)
          }
          goals.set(goalId, next)
          activeGoal = Option.some(next)
          steps.push(Story.then(journal, GoalSet.make({ goal: next, deactivated })))
          break
        }
        case 'completeGoal':
        case 'removeGoal':
          steps.push(
            Story.when(journal, action === 'completeGoal' ? CompleteGoal.make({ goalId }) : RemoveGoal.make({ goalId }))
          )
          if (goal === undefined) {
            steps.push(Story.rejected(GoalNotFound.make({ goalId })))
            break
          }
          if (action === 'completeGoal' && goal.completedAt !== null) {
            steps.push(Story.rejected(GoalAlreadyCompleted.make({ goalId })))
            break
          }
          if (Option.exists(activeGoal, (entry) => entry.id === goalId)) {
            activeGoal = Option.none()
          }
          if (action === 'removeGoal') {
            goals.delete(goalId)
            steps.push(Story.then(journal, GoalRemoved.make({ goalId })))
          } else {
            const next = { ...goal, isActive: false, completedAt: start }
            goals.set(goalId, next)
            steps.push(Story.then(journal, GoalCompleted.make({ goal: next })))
          }
      }
      const expectedSchedules = Rec.fromEntries(schedules)
      const expectedGoals = Rec.fromEntries(goals)
      steps.push(
        Story.view(JournalProfile, id, (profile) => {
          assert.deepEqual(profile.schedules, expectedSchedules)
          assert.deepEqual(profile.goals, expectedGoals)
          assert.isAtMost(Arr.filter(Rec.values(profile.schedules), ({ isActive }) => isActive).length, 1)
          assert.isAtMost(Arr.filter(Rec.values(profile.goals), ({ isActive }) => isActive).length, 1)
        })
      )
    }
    return checkSnapshot(steps, {
      preferences: { timezone },
      weights: { [baseline.id]: baseline },
      injections: {},
      schedules: Rec.fromEntries(schedules),
      goals: Rec.fromEntries(goals),
    })
  },
  { timeout: 20_000, arbitrary: { runs: 50 } }
)
