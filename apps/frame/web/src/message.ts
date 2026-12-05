import * as Schema from 'effect/Schema'
import { defineMessageUnion } from 'foldkit/message'

import {
  AmbientPhotos,
  PhotoId,
  ReadyToWatch,
  CalendarDate,
  CalendarEvent,
  FrameSettings,
  LogbookDue,
  LogbookTask,
  MediaAction,
  MediaSnapshot,
  ShoppingItem,
  ShoppingItemStatus,
  Weather,
} from '#shared'

/** Screens reachable from the rail. */
export const Screen = Schema.Literals(['today', 'calendar', 'shopping', 'media', 'logbook'])

export type Screen = typeof Screen.Type

/** Calendar layouts. */
export const CalendarMode = Schema.Literals(['day', 'week'])

export type CalendarMode = typeof CalendarMode.Type

// ============================================
// Messages
// ============================================

export const Message = defineMessageUnion({
  TickedClock: { now: Schema.DateTimeUtc },
  Interacted: {},
  SettledAmbientPhoto: { id: PhotoId, loaded: Schema.Boolean },
  SucceededFetchAmbientPhotos: { photos: AmbientPhotos, session: Schema.Int },
  FailedFetchAmbientPhotos: {},
  SucceededFetchReadyToWatch: { titles: ReadyToWatch },
  FailedFetchReadyToWatch: {},
  ClickedScreen: { screen: Screen },
  ClickedCalendarMode: { mode: CalendarMode },
  ClickedShift: { direction: Schema.Literals([-1, 1]) },
  ClickedToday: {},
  // Opens the calendar on one date in the given layout, from a day heading, a card title, or the clock.
  ClickedDate: { date: CalendarDate, mode: CalendarMode },
  ClickedEvent: { event: CalendarEvent },
  ClickedWeather: {},
  ClosedDetail: {},
  ClickedShoppingItem: { uid: Schema.String, status: ShoppingItemStatus },
  ChangedShoppingDraft: { value: Schema.String },
  SubmittedShoppingItem: {},
  ClickedLogbookDone: { task: LogbookTask },
  ConfirmedLogbookDone: { task: LogbookTask },
  CancelledLogbookDone: {},
  ClickedMediaAction: { action: MediaAction },
  RefreshDue: {
    source: Schema.Literals(['calendar', 'weather', 'logbook', 'shopping', 'media', 'version', 'ready', 'photos']),
  },

  SucceededFetchSettings: { settings: FrameSettings },
  FailedFetchSettings: { isServerReachable: Schema.Boolean },
  SucceededFetchUpcoming: { events: Schema.Array(CalendarEvent) },
  FailedFetchUpcoming: { isServerReachable: Schema.Boolean },
  SucceededFetchWeek: { from: CalendarDate, events: Schema.Array(CalendarEvent) },
  FailedFetchWeek: { isServerReachable: Schema.Boolean },
  SucceededFetchWeather: { weather: Weather },
  FailedFetchWeather: { isServerReachable: Schema.Boolean },
  SucceededFetchLogbookDue: { report: LogbookDue, revision: Schema.Int },
  FailedFetchLogbookDue: {},
  SucceededCompleteLogbookTask: { report: LogbookDue },
  FailedCompleteLogbookTask: { commandId: Schema.String },
  SucceededFetchShopping: { items: Schema.Array(ShoppingItem) },
  FailedFetchShopping: { isServerReachable: Schema.Boolean },
  SucceededFetchMedia: { media: MediaSnapshot },
  FailedFetchMedia: { isServerReachable: Schema.Boolean },
  SucceededMediaAction: { action: MediaAction, media: MediaSnapshot },
  FailedMediaAction: { action: MediaAction },

  // A deploy is detected by comparing the server's version with the one this page booted with.
  CheckedVersion: { version: Schema.String },
  FailedCheckVersion: {},
  StartedReload: {},
})

export type Message = typeof Message.Type
