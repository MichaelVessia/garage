import * as Context from 'effect/Context'
import * as Duration from 'effect/Duration'

export const CalendarTimeout = Context.Reference('@garage/frame/CalendarTimeout', {
  defaultValue: () => Duration.seconds(10),
})

export const HomeAssistantTimeout = Context.Reference('@garage/frame/HomeAssistantTimeout', {
  defaultValue: () => Duration.seconds(10),
})

export const LogbookTimeout = Context.Reference('@garage/frame/LogbookTimeout', {
  defaultValue: () => Duration.seconds(10),
})

export const ImmichTimeout = Context.Reference('@garage/frame/ImmichTimeout', {
  defaultValue: () => Duration.seconds(10),
})

export const SeerrTimeout = Context.Reference('@garage/frame/SeerrTimeout', {
  defaultValue: () => Duration.seconds(10),
})

export const TmdbTimeout = Context.Reference('@garage/frame/TmdbTimeout', {
  defaultValue: () => Duration.seconds(10),
})
