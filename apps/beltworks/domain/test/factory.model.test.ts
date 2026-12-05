import { assert, it } from '@effect/vitest'
import * as Arr from 'effect/Array'
import * as Option from 'effect/Option'
import * as Rec from 'effect/Record'
import * as Schema from 'effect/Schema'

import {
  Building,
  CommandRejected,
  Facing,
  Game,
  GridCell,
  Progression,
  ResourceVein,
  applyEdits,
  createRuntime,
  createRuntimeFromSave,
  exportSave,
} from '../src/index.ts'
import type { Command, Direction } from '../src/index.ts'
import { fixtures } from './fixtures.ts'

const { advance, belt, place } = fixtures
const board = Game.Inspector(
  'Test/CommandModel',
  {
    queries: {
      buildings: Game.Query({
        selection: {
          cell: Game.Query.read(GridCell),
          building: Game.Query.read(Building),
          facing: Game.Query.read(Facing),
        },
      }),
      veins: Game.Query({ selection: { cell: Game.Query.read(GridCell), vein: Game.Query.read(ResourceVein) } }),
    },
    resources: { progress: Game.System.readResource(Progression) },
  },
  ({ queries, resources }) => {
    const { buildings, veins } = queries
    return {
      buildings: Rec.fromEntries(
        Arr.map(buildings.each(), (entity) => {
          const { gx, gy } = buildings.data.cell.get(entity)
          return [
            `${gx},${gy}`,
            { kind: buildings.data.building.get(entity).kind, dir: buildings.data.facing.get(entity).dir },
          ]
        })
      ),
      deposits: Arr.map(veins.each(), (entity) => ({
        ...veins.data.cell.get(entity),
        value: veins.data.vein.get(entity).value,
      })),
      progress: resources.progress.get(),
    }
  }
)

const Seed = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xff_ff_ff_ff }))
const Direction = Schema.Literals(['N', 'E', 'S', 'W'])
const nextDirection = { N: 'E', E: 'S', S: 'W', W: 'N' } satisfies Record<Direction, Direction>
const Edit = Schema.Struct({
  action: Schema.Literals(['belt', 'extractor', 'splitter', 'rotate', 'remove', 'clear']),
  gx: Schema.Int.check(Schema.isBetween({ minimum: 11, maximum: 18 })),
  gy: Schema.Literals([11, 12, 13]),
  dir: Direction,
})
const Batch = Schema.Array(Edit).check(Schema.isMinLength(1), Schema.isMaxLength(4))

it.prop(
  'matches the starter workshop placement rules across generated edit batches',
  [Seed, Schema.Array(Batch).check(Schema.isMinLength(8), Schema.isMaxLength(30))],
  ([seed, batches]) => {
    const factory = createRuntime(seed)
    const deposits = new Set(Arr.map(factory.inspect(board).deposits, ({ gx, gy }) => `${gx},${gy}`))
    const model = new Map<string, { kind: 'hub' | 'belt' | 'extractor'; dir: Direction }>()
    for (const cell of ['17,12', '17,13', '18,12', '18,13']) {
      model.set(cell, { kind: 'hub', dir: 'N' })
    }
    let rejected = 0
    const observe = Game.Schedule(
      Game.System(
        'Test/ObserveEdits',
        { events: { rejected: Game.System.readEvent(CommandRejected) } },
        ({ events }) => {
          rejected = events.rejected.all().length
        }
      )
    )
    const firstBelt = { action: 'belt', gx: 12, gy: 11, dir: 'E' } as const
    const starterBatch = [firstBelt, { ...firstBelt, dir: 'W' }, { ...firstBelt, action: 'rotate' }] as const
    for (const batch of [starterBatch, ...batches]) {
      let expectedRejections = 0
      for (const { action, gx, gy, dir } of batch) {
        const cell = `${gx},${gy}`
        const current = model.get(cell)
        let command: Command
        switch (action) {
          case 'clear':
            command = { type: 'clearFloor' }
            for (const [key, building] of model) {
              if (building.kind !== 'hub') {
                model.delete(key)
              }
            }
            break
          case 'remove':
          case 'rotate':
            command = { type: action === 'remove' ? 'removeBuilding' : 'rotateBuilding', gx, gy }
            if (current === undefined || current.kind === 'hub') {
              expectedRejections++
            } else if (action === 'remove') {
              model.delete(cell)
            } else {
              model.set(cell, { ...current, dir: nextDirection[current.dir] })
            }
            break
          default:
            command = { type: 'placeBuilding', kind: action, gx, gy, dir }
            if (
              gx < 12 ||
              current !== undefined ||
              action === 'splitter' ||
              (action === 'extractor' && !deposits.has(cell))
            ) {
              expectedRejections++
            } else {
              model.set(cell, { kind: action, dir })
            }
        }
        place(factory, command)
      }
      factory.tick(applyEdits, observe)
      assert.strictEqual(rejected, expectedRejections)
      assert.deepEqual(factory.inspect(board).buildings, Rec.fromEntries(model))
    }
  },
  { arbitrary: { runs: 75 } }
)

it.prop(
  'resumes seeded production deterministically with non-negative stock and rates',
  [
    Seed,
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 300 })),
    Schema.Int.check(Schema.isBetween({ minimum: 260, maximum: 600 })),
  ],
  ([seed, before, after]) => {
    const factory = createRuntime(seed)
    const deposit = Arr.findFirst(factory.inspect(board).deposits, ({ value, gy }) => value === 1 && gy === 12)
    if (Option.isNone(deposit)) {
      assert.fail('The starter workshop must have a vein of ones in row 12')
    }
    const { gx, gy } = deposit.value
    place(factory, { type: 'placeBuilding', kind: 'extractor', gx, gy, dir: 'E' })
    for (let x = gx + 1; x < 17; x++) {
      place(factory, belt(x, gy))
    }
    advance(factory, before)
    let previousDelivered = factory.inspect(board).progress.totalDelivered
    const restored = createRuntimeFromSave(exportSave(factory))
    if (!restored.ok) {
      assert.fail('A running factory must restore from its save')
    }

    advance(factory, after)
    for (let elapsed = 0; elapsed < after;) {
      const ticks = Math.min(30, after - elapsed)
      advance(restored.value, ticks)
      elapsed += ticks
      const { runTicks, vault, rateByValue, sparks, totalDelivered } = restored.value.inspect(board).progress
      assert.strictEqual(runTicks, before + elapsed)
      assert.isTrue(Arr.every([sparks, ...Rec.values(vault), ...Rec.values(rateByValue)], (value) => value >= 0))
      assert.isAtLeast(totalDelivered, previousDelivered)
      assert.isAtMost(totalDelivered - previousDelivered, ticks)
      previousDelivered = totalDelivered
    }
    assert.isAbove(factory.inspect(board).progress.totalDelivered, 0)
    assert.deepEqual(exportSave(restored.value), exportSave(factory))
  },
  { timeout: 20_000, arbitrary: { runs: 50 } }
)
