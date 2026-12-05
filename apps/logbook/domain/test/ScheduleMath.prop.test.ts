import { assert, it } from '@effect/vitest'
import * as DateTime from 'effect/DateTime'
import * as Schema from 'effect/Schema'

import { computeDueStatus, computeNextDue } from '../src/ScheduleMath.ts'
import { Cadence, IsoDate, MeterUnit } from '../src/Values.ts'

const dayMs = 86_400_000
const horizon = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 }))
const dayNumber = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 47_481 }))
const asDate = (day: number) => IsoDate.make(DateTime.formatIsoDateUtc(DateTime.makeUnsafe(day * dayMs)))

it.prop(
  'adds calendar and meter intervals independently and classifies both thresholds',
  [dayNumber, horizon, horizon, MeterUnit, horizon, horizon],
  ([day, days, meter, unit, interval, window]) => {
    const reference = asDate(day)
    const nextDueOn = asDate(day + days)
    const every = interval / 4
    const nextDueMeter = meter + every
    assert.deepEqual(computeNextDue(Cadence.cases.IntervalDays.make({ days }), reference, meter), { nextDueOn })
    assert.deepEqual(computeNextDue(Cadence.cases.MeterInterval.make({ every, unit }), reference, meter), {
      nextDueMeter,
    })
    const cadence = Cadence.cases.Either.make({ days, every, unit })
    assert.deepEqual(computeNextDue(cadence, reference, meter), { nextDueOn, nextDueMeter })
    assert.deepEqual(computeNextDue(cadence, reference), { nextDueOn })

    const dateDue = { nextDueOn, withinDays: window, withinMeter: window }
    assert.strictEqual(computeDueStatus({ ...dateDue, nowDate: asDate(day + days - window - 1) }), 'ok')
    assert.strictEqual(computeDueStatus({ ...dateDue, nowDate: asDate(day + days - window) }), 'due_soon')
    assert.strictEqual(computeDueStatus({ ...dateDue, nowDate: nextDueOn }), 'due_soon')
    assert.strictEqual(computeDueStatus({ ...dateDue, nowDate: asDate(day + days + 1) }), 'overdue')

    const meterDue = { nextDueMeter, withinDays: window, withinMeter: window }
    assert.strictEqual(
      computeDueStatus({ ...meterDue, nowDate: reference, currentMeter: nextDueMeter - window - 0.25 }),
      'ok'
    )
    assert.strictEqual(
      computeDueStatus({ ...meterDue, nowDate: reference, currentMeter: nextDueMeter - window }),
      'due_soon'
    )
    assert.strictEqual(computeDueStatus({ ...meterDue, nowDate: reference, currentMeter: nextDueMeter }), 'due_soon')
    assert.strictEqual(
      computeDueStatus({ ...meterDue, nowDate: reference, currentMeter: nextDueMeter + 0.25 }),
      'overdue'
    )
  },
  { arbitrary: { runs: 75 } }
)

it.prop(
  'selects the first strictly later annual date, including short months',
  [
    dayNumber,
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 31 })),
  ],
  ([day, month, wantedDay]) => {
    const reference = asDate(day)
    const { year } = DateTime.toPartsUtc(DateTime.makeUnsafe(day * dayMs))
    const occurrence = (y: number) => {
      const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)
      const lastDay = month === 2 ? (leap ? 29 : 28) : month <= 7 ? 30 + (month % 2) : 31 - (month % 2)
      return IsoDate.make(
        DateTime.formatIsoDateUtc(DateTime.makeUnsafe({ year: y, month, day: Math.min(lastDay, wantedDay) }))
      )
    }
    const currentYear = occurrence(year)
    assert.deepEqual(computeNextDue(Cadence.cases.Seasonal.make({ month, day: wantedDay }), reference), {
      nextDueOn: currentYear > reference ? currentYear : occurrence(year + 1),
    })
  },
  { arbitrary: { runs: 75 } }
)
