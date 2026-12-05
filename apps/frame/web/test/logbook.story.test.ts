// @vitest-environment happy-dom
import { describe, expect, it } from '@effect/vitest'
import * as DateTime from 'effect/DateTime'
import * as Option from 'effect/Option'
import { Scene } from 'foldkit'

import { CalendarDate, IanaTimezone } from '#shared'
import type { LogbookDue } from '#shared'

import { CompleteLogbookTask, FetchLogbookDue } from '../src/command.js'
import { init, update } from '../src/main.js'
import type { Model } from '../src/main.js'
import { Message } from '../src/message.js'
import { view } from '../src/view.js'

const ready: Model = {
  ...init({ now: DateTime.makeUnsafe('2026-11-25T15:00:00Z'), bootVersion: Option.none() }).model,
  timezone: Option.some(IanaTimezone.make('America/New_York')),
}

const task = { assetId: 'bicycle', scheduleId: 'tune-up' }
const empty: LogbookDue = { generatedOn: '', overdue: [], dueSoon: [], warrantiesExpiring: [], pendingRepairs: [] }
const report: LogbookDue = {
  generatedOn: CalendarDate.make('2026-11-25'),
  overdue: [
    {
      ...task,
      assetName: 'Bicycle',
      title: 'Tune-up',
      category: 'transport',
      nextDueOn: CalendarDate.make('2026-11-18'),
      nextDueMeter: 250,
      meterUnit: 'miles',
    },
  ],
  dueSoon: [
    {
      assetId: 'furnace',
      scheduleId: 'filter',
      assetName: 'Furnace',
      title: 'Replace filter',
      category: 'equipment',
      nextDueOn: CalendarDate.make('2026-12-02'),
    },
  ],
  pendingRepairs: [],
  warrantiesExpiring: [
    {
      assetId: 'washer',
      assetName: 'Washer',
      warrantyId: 'parts',
      label: 'Parts warranty',
      expiresOn: CalendarDate.make('2026-12-15'),
      daysRemaining: 20,
    },
  ],
}

const refreshed = { ...report, overdue: [] }
const loaded: Model = { ...ready, logbook: Option.some(report) }
const logbook = Scene.role('button', { name: /^Logbook/u })
const railBadge = Scene.within(logbook, Scene.selector('.rail-badge'))
const overdue = Scene.selector('.logbook-group.is-overdue')
const done = Scene.within(overdue, Scene.role('button', { name: 'Done' }))
const confirm = Scene.role('button', { name: 'Confirm' })
const cancel = Scene.role('button', { name: 'Cancel' })
const completion = CompleteLogbookTask({ task, retryCommandId: Option.none() })

describe('Logbook screen', () => {
  it('opens from the rail and shows each type of item', () => {
    Scene.scene(
      { update, view },
      Scene.given(loaded),
      Scene.expect(railBadge).toHaveText('3'),
      Scene.expect(railBadge).toHaveClass('is-overdue'),
      Scene.click(logbook),
      Scene.expect(logbook).toHaveAttr('aria-pressed', 'true'),
      Scene.expect(Scene.role('heading', { name: 'Logbook', level: 1 })).toExist(),
      Scene.expect(Scene.role('heading', { name: 'Overdue' })).toExist(),
      Scene.expect(overdue).toContainText('Bicycle'),
      Scene.expect(overdue).toContainText('transport'),
      Scene.expect(overdue).toContainText('Nov 18 · 7d overdue'),
      Scene.expect(overdue).toContainText('Due at 250 miles'),
      Scene.expect(Scene.role('heading', { name: 'Due soon' })).toExist(),
      Scene.expect(Scene.text('Dec 2 · in 7 days')).toExist(),
      Scene.expect(Scene.role('heading', { name: 'Warranties expiring' })).toExist(),
      Scene.expect(Scene.text('Parts warranty')).toExist(),
      Scene.expect(Scene.text('Dec 15 · 20 days left')).toExist()
    )
  })

  it('shows and counts an undated repair with a link to the asset', () => {
    const pending = {
      assetId: 'pump/1 ?',
      assetName: 'Pump',
      workId: 'seal',
      title: 'Replace seal',
      notes: 'Spare in drawer',
    }
    const data = { ...empty, assetOrigin: 'https://logbook.example', pendingRepairs: [pending] }
    Scene.scene(
      { update, view },
      Scene.given({ ...ready, logbook: Option.some(data) }),
      Scene.expect(railBadge).toHaveText('1'),
      Scene.click(logbook),
      Scene.expect(Scene.role('heading', { name: 'Pending repairs' })).toExist(),
      Scene.expect(Scene.text('Replace seal')).toExist(),
      Scene.expect(Scene.text('Spare in drawer')).toExist(),
      Scene.expect(Scene.role('link', { name: 'Pump' })).toHaveAttr(
        'href',
        'https://logbook.example/assets/pump%2F1%20%3F'
      )
    )
  })

  it.each([Option.none<LogbookDue>(), Option.some(empty)])('shows a calm empty screen for report %s', (data) => {
    Scene.scene(
      { update, view },
      Scene.given({ ...ready, logbook: data }),
      Scene.expect(railBadge).toBeAbsent(),
      Scene.click(logbook),
      Scene.expect(Scene.text('All caught up')).toExist(),
      Scene.expect(Scene.selector('.logbook')).not.toContainText(/Loading|unavailable|Offline/u),
      Scene.expect(Scene.role('heading', { level: 2 })).toBeAbsent()
    )
  })

  it('sends one completion on Confirm and updates the list and rail badge', () => {
    Scene.scene(
      { update, view },
      Scene.given(loaded),
      Scene.click(logbook),
      Scene.click(done),
      Scene.expect(confirm).toExist(),
      Scene.expect(cancel).toExist(),
      Scene.Command.expectNone(),
      Scene.click(confirm),
      Scene.Command.expectExact(completion),
      Scene.expect(Scene.role('status')).toHaveText('Saving…'),
      Scene.Command.resolve(completion, Message.SucceededCompleteLogbookTask({ report: refreshed })),
      Scene.expect(Scene.text('Tune-up')).toBeAbsent(),
      Scene.expect(overdue).toBeAbsent(),
      Scene.expect(railBadge).toHaveText('2'),
      Scene.expect(railBadge).not.toHaveClass('is-overdue')
    )
  })

  it('keeps the completion report when an older read arrives late', () => {
    const opened = { ...loaded, screen: 'logbook' } satisfies Model
    const confirming = update(opened, Message.ClickedLogbookDone({ task }))
    const saving = update(confirming.model, Message.ConfirmedLogbookDone({ task }))
    const saved = update(saving.model, Message.SucceededCompleteLogbookTask({ report: refreshed }))
    const late = update(saved.model, Message.SucceededFetchLogbookDue({ report, revision: 0 }))

    expect(late.model.logbook).toEqual(Option.some(refreshed))
  })

  it('moves or dismisses confirmation without completing a task', () => {
    const nextRow = Scene.selector('.logbook-group:not(.is-overdue) .logbook-row')
    Scene.scene(
      { update, view },
      Scene.given(loaded),
      Scene.click(logbook),
      Scene.click(done),
      Scene.click(Scene.within(nextRow, Scene.role('button', { name: 'Done' }))),
      Scene.expect(done).toExist(),
      Scene.expect(Scene.within(nextRow, confirm)).toExist(),
      Scene.click(cancel),
      Scene.expect(confirm).toBeAbsent(),
      Scene.click(done),
      Scene.click(Scene.role('button', { name: 'Today', pressed: false })),
      Scene.click(logbook),
      Scene.expect(done).toExist(),
      Scene.expect(confirm).toBeAbsent(),
      Scene.Command.expectNone()
    )
  })

  it('keeps the last report on a refresh failure and allows a retry on a completion failure', () => {
    Scene.scene(
      { update, view },
      Scene.given(loaded),
      Scene.Subscription.emit(Message.RefreshDue({ source: 'logbook' })),
      Scene.Command.resolve(FetchLogbookDue({ revision: 0 }), Message.FailedFetchLogbookDue()),
      Scene.click(logbook),
      Scene.click(done),
      Scene.click(confirm),
      Scene.Command.resolve(completion, Message.FailedCompleteLogbookTask({ commandId: 'first-attempt' })),
      Scene.expect(Scene.role('status')).toContainText('Could not confirm completion'),
      Scene.expect(railBadge).toHaveText('3'),
      Scene.click(done),
      Scene.click(confirm),
      Scene.Command.expectExact(CompleteLogbookTask({ task, retryCommandId: Option.some('first-attempt') })),
      Scene.Command.resolve(CompleteLogbookTask, Message.SucceededCompleteLogbookTask({ report: refreshed }))
    )
  })
})
