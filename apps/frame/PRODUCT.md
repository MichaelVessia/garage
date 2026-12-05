# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Two adults in one household. They glance at the frame from 1 to 3 metres while cooking or passing through the kitchen, and touch it up close now and then to page the calendar, check off or add shopping items, or control home media.

## Product Purpose

Frame is the household's wall dashboard on a rooted 10-inch photo frame in the kitchen. It answers "what time is it and what is happening today" from across the room, and gives quick touch access to the family calendar, the shopping list, and home media. Success means the clock and today's events are readable at a glance without walking up to it, and every touch action works on the first tap.

## Operating Context

- Mounted on or near the kitchen counter, landscape, viewed while standing and moving; hands may be busy or wet.
- Always on. After idle time, and sooner at night, it switches to Ambient. From 07:00 to 21:00, Ambient can show photos behind the clock. At night it shows the dim clock. A tap wakes the frame.
- Data comes from the family Google calendar (one shared calendar, with the event colours picked in Google), Home Assistant weather, the Home Assistant shopping list, and Home Assistant media players, speaker zones, and Spotify. Immich supplies the Ambient photos. Seerr supplies available requests from the Jellyfin library.
- Updates ship over the network and the page reloads itself; the device is rarely touched for maintenance.

## Capabilities and Constraints

- Screens: Today, Calendar (day and week), Shopping (check off, add with the on-screen keyboard, put past items back with one tap from "Buy again"), Media (power, playback, volume, mute, source; speaker zones; Spotify now playing and "play on"), an ambient clock, and detail sheets: any event opens its time, place, and notes, and the weather card opens the hourly and daily forecast.
- **Ready to Watch** on Media shows the five latest available requests. Today links to Media when a request became available in the last 48 hours.
- **Quick Play** on Media starts a configured music preset in one tap. The screen shows the request status and offers playback controls on the configured player card.
- Display: 1280 × 800 CSS pixels at density 160, landscape, touch only (no hover, no keyboard except the Android on-screen keyboard).
- Engine: Android System WebView 106 on a 1 GB Android 6 device. No CSS nesting, `:has()`, `oklch()`, `color-mix()`, dynamic viewport units, 4/8-digit hex colours, or JS APIs newer than Chrome 106; `bun run build` and the Chromium 106 preflight enforce this. Keep rendering and animation light.
- The Android on-screen keyboard covers the lower half of the screen while typing.
- The frame cannot reach the internet. Frame serves the fonts, photo previews, and posters on its own origin.

## Brand Commitments

- Standing preference (2026-11-01): the category standard for family wall dashboards, executed at the craft level of Skylight / Hearth family calendars and Home Assistant's newer dashboards (tile cards, sections). No invented visual world; distinction comes from finish, alignment, and readability.
- Layout and type were originally adapted from Wes Bos's MIT photo-frame-dashboard; nothing about that look is binding.

## Evidence on Hand

Real calendar, weather, shopping, photo, and media data come only from the household's own services at runtime. Fixtures and screenshots in the repository must stay synthetic.

## Product Principles

- Glanceable first: time and today's events win the space and contrast; everything else yields.
- One tap, obvious result: every control is large, labelled, and shows its new state at once.
- Calm in the kitchen: no motion or colour that pulls attention without a reason.
- Honest status: unavailable, offline, or loading states read as such, never as empty.

## Accessibility & Inclusion

Readable at 1 to 3 metres for adult eyes; strong contrast in both a bright kitchen and at night.
