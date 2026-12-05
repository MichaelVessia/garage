import * as Arr from 'effect/Array'
import * as DateTime from 'effect/DateTime'
import * as Duration from 'effect/Duration'
import * as Option from 'effect/Option'
import * as P from 'effect/Predicate'
import type { Html } from 'foldkit/html'

import type { CalendarDate, LogbookDue, LogbookMaintenance, LogbookTask } from '#shared'

import { sameLogbookTask } from '../main.js'
import type { Model } from '../main.js'
import { Message } from '../message.js'
import { classes } from './shared.js'
import type { H } from './shared.js'

export const logbookCount = (report: LogbookDue): number =>
  report.overdue.length + report.dueSoon.length + report.warrantiesExpiring.length + report.pendingRepairs.length

const shortDate = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })

const dayCount = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`

const dueDateLabel = (date: CalendarDate, generatedOn: LogbookDue['generatedOn']): string => {
  const label = shortDate.format(Date.parse(date))
  if (generatedOn === '') {
    return label
  }

  const delta = Duration.toDays(DateTime.distance(DateTime.makeUnsafe(generatedOn), DateTime.makeUnsafe(date)))
  const relative = delta < 0 ? `${-delta}d overdue` : delta === 0 ? 'due today' : `in ${dayCount(delta)}`

  return `${label} · ${relative}`
}

const viewActions = (h: H, task: LogbookTask, current: Model['logbookAction']) => {
  const action = Option.getOrUndefined(current)
  const isSelected = action !== undefined && sameLogbookTask({ left: task, right: action.task })
  const isBusy = action?._tag === 'Completing'

  if (isSelected && isBusy) {
    return h.div([h.Class('logbook-actions logbook-saving'), h.Role('status')], ['Saving…'])
  }

  return h.div(
    [h.Class('logbook-actions')],
    isSelected && action?._tag === 'Confirming'
      ? [
          h.button([h.Type('button'), h.Class('btn'), h.OnClick(Message.CancelledLogbookDone())], ['Cancel']),
          h.button(
            [h.Type('button'), h.Class('btn btn-primary'), h.OnClick(Message.ConfirmedLogbookDone({ task }))],
            ['Confirm']
          ),
        ]
      : [
          h.button(
            [h.Type('button'), h.Class('btn'), h.Disabled(isBusy), h.OnClick(Message.ClickedLogbookDone({ task }))],
            ['Done']
          ),
        ]
  )
}

const assetSegment = (id: string): string => (id === '.' || id === '..' ? ':' + id : encodeURIComponent(id))

const assetLink = (h: H, item: { assetId: string; assetName: string }, origin: Option.Option<string>): Html =>
  Option.isNone(origin)
    ? h.span([], [item.assetName])
    : h.a(
        [h.Class('logbook-asset-link'), h.Href(`${origin.value}/assets/${assetSegment(item.assetId)}`)],
        [item.assetName]
      )

const rowKey = (assetId: string, recordId: string): string => `${assetId.length}:${assetId}${recordId}`

const viewMaintenanceRow = (
  h: H,
  item: LogbookMaintenance,
  report: LogbookDue,
  action: Model['logbookAction']
): Html => {
  const { assetId, scheduleId, title, category, nextDueOn, nextDueMeter, meterUnit } = item

  return h.li(
    [h.Key(rowKey(assetId, scheduleId)), h.Class('card logbook-row')],
    [
      h.div(
        [h.Class('logbook-row-main')],
        [
          h.b([h.Class('logbook-task')], [title]),
          h.div(
            [h.Class('logbook-meta')],
            [
              assetLink(h, item, Option.fromUndefinedOr(report.assetOrigin)),
              h.span([h.Class('logbook-category')], [category]),
            ]
          ),
        ]
      ),
      h.div(
        [h.Class('logbook-due num')],
        [
          ...(nextDueOn === undefined ? [] : [h.span([], [dueDateLabel(nextDueOn, report.generatedOn)])]),
          ...(nextDueMeter === undefined
            ? []
            : [
                h.span(
                  [],
                  [
                    `Due at ${nextDueMeter.toLocaleString('en-US')}${meterUnit !== undefined && meterUnit !== '' ? ` ${meterUnit}` : ''}`,
                  ]
                ),
              ]),
        ]
      ),
      viewActions(h, { assetId, scheduleId }, action),
    ]
  )
}

const viewWarrantyRow = (h: H, item: LogbookDue['warrantiesExpiring'][number], origin: Option.Option<string>): Html =>
  h.li(
    [h.Key(rowKey(item.assetId, item.warrantyId)), h.Class('card logbook-row')],
    [
      h.div(
        [h.Class('logbook-row-main')],
        [h.b([h.Class('logbook-task')], [item.label]), h.span([h.Class('logbook-meta')], [assetLink(h, item, origin)])]
      ),
      h.div(
        [h.Class('logbook-due num')],
        [`${shortDate.format(Date.parse(item.expiresOn))} · ${dayCount(item.daysRemaining)} left`]
      ),
    ]
  )

const viewSection = (h: H, title: string, rows: ReadonlyArray<Html>, isOverdue = false): ReadonlyArray<Html> =>
  rows.length === 0
    ? []
    : [
        h.section(
          [h.Class(classes('logbook-group', isOverdue && 'is-overdue'))],
          [h.h2([h.Class('logbook-section-title')], [title]), h.ul([h.Class('logbook-list')], rows)]
        ),
      ]

export const viewLogbook = ({ h, model }: { h: H; model: Model }): Html => {
  const report = Option.getOrUndefined(model.logbook)
  const hasItems = report !== undefined && logbookCount(report) > 0

  return h.div(
    [h.Class('screen logbook')],
    [
      h.header(
        [h.Class('toolbar')],
        [
          h.h1([h.Class('screen-title')], ['Logbook']),
          ...(hasItems
            ? [
                h.div(
                  [h.Class('logbook-summary num')],
                  [
                    ...(report.overdue.length > 0
                      ? [h.span([h.Class('is-overdue')], [`${report.overdue.length} overdue`])]
                      : []),
                    ...(report.dueSoon.length > 0 ? [h.span([], [`${report.dueSoon.length} due soon`])] : []),
                    ...(report.pendingRepairs.length > 0
                      ? [h.span([], [`${report.pendingRepairs.length} pending`])]
                      : []),
                    ...(report.warrantiesExpiring.length > 0
                      ? [h.span([], [`${report.warrantiesExpiring.length} expiring`])]
                      : []),
                  ]
                ),
              ]
            : [h.p([h.Class('logbook-summary')], ['All caught up'])]),
        ]
      ),
      ...(Option.exists(model.logbookAction, P.isTagged('CompletionFailed'))
        ? [h.p([h.Class('logbook-notice'), h.Role('status')], ['Could not confirm completion. Tap Done to try again.'])]
        : []),
      h.div(
        [h.Class('logbook-body')],
        hasItems
          ? [
              ...viewSection(
                h,
                'Overdue',
                Arr.map(report.overdue, (item) => viewMaintenanceRow(h, item, report, model.logbookAction)),
                true
              ),
              ...viewSection(
                h,
                'Due soon',
                Arr.map(report.dueSoon, (item) => viewMaintenanceRow(h, item, report, model.logbookAction))
              ),
              ...viewSection(
                h,
                'Pending repairs',
                Arr.map(report.pendingRepairs, (repair) =>
                  h.li(
                    [h.Key(rowKey(repair.assetId, repair.workId)), h.Class('card logbook-row')],
                    [
                      h.div(
                        [h.Class('logbook-row-main')],
                        [
                          h.b([h.Class('logbook-task')], [repair.title]),
                          h.div(
                            [h.Class('logbook-meta')],
                            [assetLink(h, repair, Option.fromUndefinedOr(report.assetOrigin))]
                          ),
                          ...(repair.notes !== undefined && repair.notes !== ''
                            ? [h.span([h.Class('logbook-meta')], [repair.notes])]
                            : []),
                        ]
                      ),
                      ...(repair.dueOn !== undefined
                        ? [h.span([h.Class('logbook-due num')], [dueDateLabel(repair.dueOn, report.generatedOn)])]
                        : []),
                    ]
                  )
                )
              ),
              ...viewSection(
                h,
                'Warranties expiring',
                Arr.map(report.warrantiesExpiring, (item) =>
                  viewWarrantyRow(h, item, Option.fromUndefinedOr(report.assetOrigin))
                )
              ),
            ]
          : [h.div([h.Class('card logbook-empty')], [h.p([], ['No maintenance or warranties need attention.'])])]
      ),
    ]
  )
}
