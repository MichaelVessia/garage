import { Story } from '@alchemy.run/domain/Story'
import type { Step } from '@alchemy.run/domain/Story'
import { assert, it } from '@effect/vitest'
import * as Arr from 'effect/Array'
import * as Rec from 'effect/Record'
import * as Schema from 'effect/Schema'

import { owner } from '../src/Actor.ts'
import { AddPendingWork, PendingWorkAdded, PendingWorkAlreadyExists } from '../src/Asset/AddPendingWork.command.ts'
import { AddSchedule, ScheduleAdded, ScheduleAlreadyExists } from '../src/Asset/AddSchedule.command.ts'
import { ArchiveSchedule, ScheduleArchived } from '../src/Asset/ArchiveSchedule.command.ts'
import { Asset } from '../src/Asset/Asset.aggregate.ts'
import { LinkId, PendingWorkId, ScheduleId, WarrantyId } from '../src/Asset/Asset.id.ts'
import { AssetActivity } from '../src/Asset/AssetActivity.view.ts'
import { AssetDetail } from '../src/Asset/AssetDetail.view.ts'
import { AssetNotActive } from '../src/Asset/AssetNotActive.rejection.ts'
import { AttachLink } from '../src/Asset/AttachLink.command.ts'
import {
  CompletePendingWork,
  PendingWorkCompleted,
  PendingWorkNotOpen,
} from '../src/Asset/CompletePendingWork.command.ts'
import { CompleteTask, TaskCompleted } from '../src/Asset/CompleteTask.command.ts'
import { LogService, ServiceLogged } from '../src/Asset/LogService.command.ts'
import { MeterRollback } from '../src/Asset/MeterRollback.rejection.ts'
import { MeterUnitMismatch } from '../src/Asset/MeterUnitMismatch.rejection.ts'
import { MeterRecorded, RecordMeter } from '../src/Asset/RecordMeter.command.ts'
import { RecordWarranty } from '../src/Asset/RecordWarranty.command.ts'
import { AssetAlreadyRegistered, AssetRegistered, RegisterAsset } from '../src/Asset/RegisterAsset.command.ts'
import { RemoveLink } from '../src/Asset/RemoveLink.command.ts'
import { RemoveSpec } from '../src/Asset/RemoveSpec.command.ts'
import { RemoveWarranty } from '../src/Asset/RemoveWarranty.command.ts'
import { AssetRetired, RetireAsset } from '../src/Asset/RetireAsset.command.ts'
import { ScheduleNotFound } from '../src/Asset/ScheduleNotFound.rejection.ts'
import { SetSpec } from '../src/Asset/SetSpec.command.ts'
import { UpdateAsset } from '../src/Asset/UpdateAsset.command.ts'
import { CurrentActor } from '../src/CurrentActor.context.ts'
import { Logbook, LogbookHandlers } from '../src/Logbook.model.ts'
import { Cadence, IsoDate, MeterUnit } from '../src/Values.ts'

const story = Story.make(Logbook, { layer: LogbookHandlers })
const ref = Asset.ref('truck')
const date = IsoDate.make('2025-01-01')
const actions = ['meter', 'schedule', 'archive', 'pending', 'completePending', 'completeTask', 'service'] as const
const Edit = Schema.Struct({
  action: Schema.Literals(actions),
  slot: Schema.Literals(['a', 'b', 'c']),
  reading: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 200 })),
  correction: Schema.Boolean,
  unit: MeterUnit,
})

it.effect.prop(
  'matches the asset lifecycle and rejects invalid meter, schedule, and retired commands',
  [MeterUnit, Schema.Array(Edit).check(Schema.isMinLength(10), Schema.isMaxLength(25))],
  ([unit, edits]) => {
    const registered = { name: 'Truck', category: 'vehicle', meterUnit: unit, initialMeter: 100 } as const
    const workIds = new Map<PendingWorkId, 'open' | 'closed'>()
    const schedules = new Map<ScheduleId, { nextDueMeter: number; lastCompletedMeter?: number }>()
    const activity = ['AssetRegistered']
    let meter: number = registered.initialMeter
    let spend = 0
    const steps: Array<Step> = [
      Story.clock('2025-01-01T09:00:00Z'),
      Story.provide(CurrentActor, owner('owner@example.com')),
      Story.when(ref, RegisterAsset.make(registered)),
      Story.then(ref, AssetRegistered.make(registered)),
    ]

    const lifecycle = Arr.map(actions, (action) => ({ action, slot: 'setup', reading: 101, correction: false, unit }))
    const mismatch = {
      action: 'schedule',
      slot: 'mismatch',
      reading: 101,
      correction: false,
      unit: unit === 'miles' ? 'hours' : 'miles',
    } as const
    const rollback = { action: 'meter', slot: 'setup', reading: 99, correction: false, unit } as const
    for (const edit of [
      ...Arr.filter(lifecycle, ({ action }) => action !== 'archive'),
      mismatch,
      rollback,
      { ...rollback, correction: true },
      ...edits,
    ]) {
      const { action, slot, reading, correction } = edit
      const scheduleId = ScheduleId.make(slot)
      const workId = PendingWorkId.make(slot)
      const cadence = Cadence.cases.MeterInterval.make({ every: 25, unit: edit.unit })
      const costCents = reading + 1
      const workDetails = { meterReading: reading, costCents, performedBy: 'diy' } as const
      const readingRejection = () => MeterRollback.make({ current: meter, submitted: reading })
      const meterEffect = reading === meter ? {} : { meterAdvancedTo: reading }

      switch (action) {
        case 'meter':
          steps.push(Story.when(ref, RecordMeter.make({ reading, correction })))
          if (reading < meter && !correction) {
            steps.push(Story.rejected(readingRejection()))
          } else {
            steps.push(
              Story.then(ref, MeterRecorded.make({ reading, correction, recordedOn: date, previousReading: meter }))
            )
            meter = reading
            activity.push('MeterRecorded')
          }
          break
        case 'schedule': {
          const schedule = { title: slot, scheduleId, cadence }
          steps.push(Story.when(ref, AddSchedule.make(schedule)))
          if (schedules.has(scheduleId)) {
            steps.push(Story.rejected(ScheduleAlreadyExists.make({ scheduleId })))
          } else if (edit.unit !== unit) {
            steps.push(Story.rejected(MeterUnitMismatch.make({ configured: unit, requested: edit.unit })))
          } else {
            const due = { nextDueMeter: meter + 25 }
            schedules.set(scheduleId, due)
            steps.push(Story.then(ref, ScheduleAdded.make({ ...schedule, ...due })))
          }
          break
        }
        case 'archive':
          steps.push(
            Story.when(ref, ArchiveSchedule.make({ scheduleId })),
            schedules.delete(scheduleId)
              ? Story.then(ref, ScheduleArchived.make({ scheduleId }))
              : Story.rejected(ScheduleNotFound.make({ scheduleId }))
          )
          break
        case 'pending': {
          const work = { title: slot, workId }
          steps.push(Story.when(ref, AddPendingWork.make(work)))
          if (workIds.has(workId)) {
            steps.push(Story.rejected(PendingWorkAlreadyExists.make({ workId })))
          } else {
            workIds.set(workId, 'open')
            steps.push(Story.then(ref, PendingWorkAdded.make(work)))
          }
          break
        }
        case 'completePending':
          steps.push(Story.when(ref, CompletePendingWork.make({ workId, ...workDetails, correction })))
          if (workIds.get(workId) !== 'open') {
            steps.push(Story.rejected(PendingWorkNotOpen.make({ workId })))
          } else if (reading < meter && !correction) {
            steps.push(Story.rejected(readingRejection()))
          } else {
            workIds.set(workId, 'closed')
            meter = reading
            spend += costCents
            activity.push('PendingWorkCompleted')
            steps.push(
              Story.then(
                ref,
                PendingWorkCompleted.make({
                  workId,
                  title: slot,
                  completedOn: date,
                  ...workDetails,
                  ...meterEffect,
                })
              )
            )
          }
          break
        case 'completeTask':
          steps.push(Story.when(ref, CompleteTask.make({ scheduleId, ...workDetails, correction })))
          if (!schedules.has(scheduleId)) {
            steps.push(Story.rejected(ScheduleNotFound.make({ scheduleId })))
          } else if (reading < meter && !correction) {
            steps.push(Story.rejected(readingRejection()))
          } else {
            const nextDueMeter = reading + 25
            schedules.set(scheduleId, { nextDueMeter, lastCompletedMeter: reading })
            meter = reading
            spend += costCents
            activity.push('TaskCompleted')
            steps.push(
              Story.then(
                ref,
                TaskCompleted.make({
                  scheduleId,
                  completedOn: date,
                  nextDueMeter,
                  ...workDetails,
                  ...meterEffect,
                })
              )
            )
          }
          break
        case 'service':
          steps.push(Story.when(ref, LogService.make({ title: slot, ...workDetails, correction })))
          if (reading < meter && !correction) {
            steps.push(Story.rejected(readingRejection()))
          } else {
            meter = reading
            spend += costCents
            activity.push('ServiceLogged')
            steps.push(
              Story.then(
                ref,
                ServiceLogged.make({
                  title: slot,
                  performedOn: date,
                  ...workDetails,
                  ...meterEffect,
                })
              )
            )
          }
      }

      const expectedMeter = meter
      const expectedSpend = spend
      const expectedSchedules = Rec.fromEntries(
        Arr.map(Array.from(schedules), ([id, { nextDueMeter, lastCompletedMeter }]) => [
          id,
          { nextDueMeter, lastCompletedMeter },
        ])
      )
      const expectedOpen = Arr.map(
        Arr.filter(Array.from(workIds), ([, status]) => status === 'open'),
        ([id]) => id
      )
      steps.push(
        Story.view(AssetDetail, ref, (asset) => {
          if (asset.status !== 'active') {
            assert.fail('The asset must stay active until retirement')
          }
          assert.deepEqual(asset.meter, { unit, reading: expectedMeter })
          assert.strictEqual(asset.totalSpendCents, expectedSpend)
          assert.sameMembers(Rec.keys(asset.pendingWork ?? {}), expectedOpen)
          assert.deepEqual(
            Rec.fromEntries(
              Arr.map(Rec.toEntries(asset.schedules), ([id, { nextDueMeter, lastCompletedMeter }]) => [
                id,
                { nextDueMeter, lastCompletedMeter },
              ])
            ),
            expectedSchedules
          )
        })
      )
    }

    const reason = { reason: 'sold' } as const
    const scheduleId = ScheduleId.make('setup')
    const workId = PendingWorkId.make('setup')
    const warrantyId = WarrantyId.make('parts')
    const linkId = LinkId.make('manual')
    const maintenance = [
      UpdateAsset.make({ name: 'Renamed' }),
      RetireAsset.make(reason),
      RecordMeter.make({ reading: meter + 1, correction: true }),
      AddSchedule.make({
        scheduleId: ScheduleId.make('retired'),
        title: 'Oil',
        cadence: Cadence.cases.IntervalDays.make({ days: 10 }),
      }),
      ArchiveSchedule.make({ scheduleId }),
      AddPendingWork.make({ workId: PendingWorkId.make('retired'), title: 'Repair' }),
      CompletePendingWork.make({ workId, performedBy: 'shop' }),
      CompleteTask.make({ scheduleId, performedBy: 'shop' }),
      LogService.make({ title: 'Repair', performedBy: 'shop' }),
      RecordWarranty.make({ warrantyId, label: 'Parts', expiresOn: date }),
      RemoveWarranty.make({ warrantyId }),
      SetSpec.make({ key: 'oil', value: '5W-30' }),
      RemoveSpec.make({ key: 'oil' }),
      AttachLink.make({ linkId, label: 'Manual', url: 'https://example.com/manual' }),
      RemoveLink.make({ linkId }),
    ]
    return story(
      ...steps,
      Story.when(ref, RetireAsset.make(reason)),
      Story.then(ref, AssetRetired.make(reason)),
      Story.when(ref, RegisterAsset.make(registered)),
      Story.rejected(AssetAlreadyRegistered.make({ assetId: ref.id })),
      ...Arr.flatMap(maintenance, (command) => [
        Story.when(ref, command),
        Story.rejected(AssetNotActive.make({ status: 'retired' })),
      ]),
      Story.then(ref),
      Story.view(AssetDetail, ref, {
        status: 'retired',
        retirementReason: reason.reason,
        meter: { unit, reading: meter },
        totalSpendCents: spend,
      }),
      Story.emitted(AssetActivity, ref, (entries) => {
        assert.deepEqual(
          Arr.map(entries, ({ event }) => event.event._tag),
          [...activity, 'AssetRetired']
        )
      })
    )
  },
  { timeout: 20_000, arbitrary: { runs: 50 } }
)
