import { assert, it } from '@effect/vitest'
import * as Arr from 'effect/Array'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'
import * as Rec from 'effect/Record'
import * as Schema from 'effect/Schema'

import { DuelCommand, DuelPhase, Seat, applyCommand, createMatch, legalCommands, projectView } from '../src/index.ts'
import type { CardValue, DuelState } from '../src/index.ts'

const Int32 = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xff_ff_ff_ff }))

function assertView(state: DuelState, viewer: Option.Option<Seat>) {
  const view = projectView(state, viewer)
  const publicKeys = [
    'viewer',
    'round',
    'score',
    'positions',
    'deckCount',
    'reshufflesRemaining',
    'discard',
    'phase',
    'turnNumber',
    'lastEvents',
    'myHand',
    'opponentHandCount',
    'legalCommands',
  ]
  assert.sameMembers(Rec.keys(view), publicKeys)
  assert.strictEqual(view.deckCount, state.deck.length)
  assert.deepStrictEqual(view.myHand, Option.match(viewer, { onNone: () => [], onSome: (seat) => state.hands[seat] }))

  const replaceHand = (seat: Seat): ReadonlyArray<CardValue> =>
    Option.contains(viewer, seat) ? state.hands[seat] : Arr.map(state.hands[seat], (card) => (card === 1 ? 5 : 1))
  const differentSecrets: DuelState = {
    ...state,
    hands: [replaceHand(0), replaceHand(1)],
    deck: [...state.deck].reverse(),
    seed: state.seed + 1,
    rngState: state.rngState + 1,
  }
  assert.deepStrictEqual(projectView(differentSecrets, viewer), view)
  assert.strictEqual(
    view.opponentHandCount,
    Option.match(viewer, { onNone: () => 0, onSome: (seat) => state.hands[seat === 0 ? 1 : 0].length })
  )
}

function assertRound(state: DuelState) {
  const cards = [...state.deck, ...state.discard, ...state.hands[0], ...state.hands[1]]
  assert.deepStrictEqual(
    cards.sort((a, b) => a - b),
    [1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5]
  )
  const [left, right] = state.positions
  assert.isTrue(Number.isInteger(left) && Number.isInteger(right) && 1 <= left && left < right && right <= 18)
}

function nextPositions(positions: DuelState['positions'], seat: Seat, command: DuelCommand): DuelState['positions'] {
  const [left, right] = positions
  const shift = (steps: number): DuelState['positions'] => (seat === 0 ? [left + steps, right] : [left, right - steps])
  return DuelCommand.match(command, {
    Move: ({ card, direction }) => shift(direction === 'forward' ? card : -card),
    DashingStrike: ({ dashCard }) => shift(dashCard),
    Retreat: ({ card }) => shift(-Math.min(card, seat === 0 ? left - 1 : 18 - right)),
    Push: ({ card }): DuelState['positions'] =>
      seat === 0 ? [left, Math.min(18, right + card)] : [Math.max(1, left - card), right],
    StartNextRound: () => [1, 18] as const,
    Rematch: () => [1, 18] as const,
    Strike: () => positions,
    Block: () => positions,
    TakeHit: () => positions,
  })
}

it.prop(
  'deals five cards per player and hides all other hands and deck order',
  [Int32, Seat],
  ([seed, starter]) => {
    const state = createMatch(seed, starter)
    assertRound(state)
    assert.lengthOf(state.hands[0], 5)
    assert.lengthOf(state.hands[1], 5)
    assert.lengthOf(state.deck, 15)
    assertView(state, Option.some(0))
    assertView(state, Option.some(1))
    assertView(state, Option.none())
  },
  { arbitrary: { runs: 75 } }
)

it.effect.prop(
  'preserves cards, positions, and hidden information through generated full matches',
  [Int32, Seat, Schema.Array(Int32).check(Schema.isMinLength(8), Schema.isMaxLength(32))],
  ([seed, starter, choices]) =>
    Effect.gen(function* () {
      let state = createMatch(seed, starter)
      let turn = 0
      let complete = false
      yield* Effect.whileLoop({
        while: () => turn < 1500 && !complete,
        body: () =>
          Effect.gen(function* () {
            assertRound(state)
            assertView(state, Option.some(0))
            assertView(state, Option.some(1))
            assertView(state, Option.none())

            const phase = state.phase
            const seat = DuelPhase.match(phase, {
              AwaitAction: ({ active }) => active,
              AwaitDefense: ({ defender }) => defender,
              RoundOver: ({ nextStarter }) => nextStarter,
              MatchOver: ({ winner }) => winner,
            })
            const commands = legalCommands(state, seat)
            assert.isNotEmpty(commands)
            const other = seat === 0 ? 1 : 0
            const otherCommands = legalCommands(state, other)
            if (DuelPhase.guards.AwaitAction(phase) || DuelPhase.guards.AwaitDefense(phase)) {
              assert.isEmpty(otherCommands)
            }
            const candidates = [
              ...Arr.map(commands, (command) => ({ seat, command }) as const),
              ...Arr.map(otherCommands, (command) => ({ seat: other, command }) as const),
            ]
            const choicesForTurn = yield* Effect.forEach(
              candidates,
              ({ seat, command }) =>
                applyCommand(state, seat, command).pipe(
                  Effect.map(({ state: next }) => {
                    assertRound(next)
                    assert.deepStrictEqual(next.positions, nextPositions(state.positions, seat, command))
                    return next
                  })
                ),
              { concurrency: 1 }
            )
            if (DuelPhase.guards.MatchOver(phase)) {
              assert.strictEqual(state.score[phase.winner], 3)
              complete = true
              return
            }
            const pick = Arr.getUnsafe(choices, turn % choices.length) % commands.length
            state = Arr.getUnsafe(choicesForTurn, pick)
          }),
        step: () => {
          turn++
        },
      })
      assert.isTrue(complete, 'The generated match must finish within 1500 commands')
    }),
  { timeout: 20_000, arbitrary: { runs: 50 } }
)
