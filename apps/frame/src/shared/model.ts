import * as Effect from 'effect/Effect'
import * as Schema from 'effect/Schema'

import { CalendarDate, IanaTimezone } from './calendar-date.js'

export class FrameVersion extends Schema.Class<FrameVersion, { readonly brand: unique symbol }>('FrameVersion')({
  version: Schema.String,
}) {}

export class FrameSettings extends Schema.Class<FrameSettings, { readonly brand: unique symbol }>('FrameSettings')({
  timezone: IanaTimezone,
}) {}

export const LogbookTask = Schema.Struct({
  assetId: Schema.String,
  scheduleId: Schema.String,
})

export type LogbookTask = typeof LogbookTask.Type

export const LogbookTaskCompletion = Schema.Struct({
  ...LogbookTask.fields,
  commandId: Schema.String,
})

export type LogbookTaskCompletion = typeof LogbookTaskCompletion.Type

const LogbookMaintenance = Schema.Struct({
  ...LogbookTask.fields,
  assetName: Schema.String,
  category: Schema.String,
  title: Schema.String,
  nextDueOn: Schema.optionalKey(CalendarDate),
  nextDueMeter: Schema.optionalKey(Schema.Finite),
  currentMeter: Schema.optionalKey(Schema.Finite),
  meterUnit: Schema.optionalKey(Schema.String),
})

export type LogbookMaintenance = typeof LogbookMaintenance.Type

const LogbookWarranty = Schema.Struct({
  assetId: Schema.String,
  assetName: Schema.String,
  warrantyId: Schema.String,
  label: Schema.String,
  expiresOn: CalendarDate,
  daysRemaining: Schema.Int,
})

const PendingRepair = Schema.Struct({
  assetId: Schema.String,
  assetName: Schema.String,
  workId: Schema.String,
  title: Schema.String,
  notes: Schema.optionalKey(Schema.String),
  dueOn: Schema.optionalKey(CalendarDate),
})

export const LogbookDue = Schema.Struct({
  assetOrigin: Schema.optionalKey(Schema.String),
  generatedOn: Schema.Union([CalendarDate, Schema.Literal('')]),
  overdue: Schema.Array(LogbookMaintenance),
  dueSoon: Schema.Array(LogbookMaintenance),
  warrantiesExpiring: Schema.Array(LogbookWarranty),
  pendingRepairs: Schema.Array(PendingRepair).pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
})

export type LogbookDue = typeof LogbookDue.Type

export const EventColor = Schema.String.check(Schema.isPattern(/^#[0-9a-f]{6}$/u))

export type EventColor = typeof EventColor.Type

export const TimedEvent = Schema.TaggedStruct('TimedEvent', {
  id: Schema.String,
  title: Schema.String,
  location: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  color: Schema.NullOr(EventColor),
  start: Schema.DateTimeUtc,
  end: Schema.DateTimeUtc,
})

export type TimedEvent = typeof TimedEvent.Type

export const AllDayEvent = Schema.TaggedStruct('AllDayEvent', {
  id: Schema.String,
  title: Schema.String,
  location: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  color: Schema.NullOr(EventColor),
  startDate: CalendarDate,
  endDate: CalendarDate,
})

export type AllDayEvent = typeof AllDayEvent.Type

export const CalendarEvent = Schema.Union([TimedEvent, AllDayEvent])

export type CalendarEvent = typeof CalendarEvent.Type

export class CalendarWindow extends Schema.Class<CalendarWindow, { readonly brand: unique symbol }>('CalendarWindow')({
  from: CalendarDate,
  to: CalendarDate,
}) {}

const ForecastDay = Schema.Struct({
  date: CalendarDate,
  condition: Schema.String,
  high: Schema.NullOr(Schema.Finite),
  low: Schema.NullOr(Schema.Finite),
  precipitationProbability: Schema.NullOr(Schema.Finite),
})

export type ForecastDay = typeof ForecastDay.Type

const ForecastHour = Schema.Struct({
  time: Schema.DateTimeUtc,
  condition: Schema.String,
  temperature: Schema.NullOr(Schema.Finite),
  precipitationProbability: Schema.NullOr(Schema.Finite),
})

export type ForecastHour = typeof ForecastHour.Type

const Wind = Schema.Struct({
  speed: Schema.Finite,
  unit: Schema.String,
  bearing: Schema.NullOr(Schema.Finite),
})

export type Wind = typeof Wind.Type

export class Weather extends Schema.Class<Weather, { readonly brand: unique symbol }>('Weather')({
  condition: Schema.String,
  temperature: Schema.NullOr(Schema.Finite),
  temperatureUnit: Schema.String,
  feelsLike: Schema.NullOr(Schema.Finite),
  humidity: Schema.NullOr(Schema.Finite),
  wind: Schema.NullOr(Wind),
  uvIndex: Schema.NullOr(Schema.Finite),
  hourly: Schema.Array(ForecastHour),
  forecast: Schema.Array(ForecastDay),
}) {}

export const ShoppingItemStatus = Schema.Literals(['needs_action', 'completed'])

export type ShoppingItemStatus = typeof ShoppingItemStatus.Type

export const ShoppingItem = Schema.Struct({
  uid: Schema.String,
  summary: Schema.String,
  status: ShoppingItemStatus,
})

export type ShoppingItem = typeof ShoppingItem.Type

export class ShoppingItemUpdate extends Schema.Class<ShoppingItemUpdate, { readonly brand: unique symbol }>(
  'ShoppingItemUpdate'
)({
  uid: Schema.String,
  status: ShoppingItemStatus,
}) {}

export class ShoppingItemAddition extends Schema.Class<ShoppingItemAddition, { readonly brand: unique symbol }>(
  'ShoppingItemAddition'
)({
  summary: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)),
}) {}
