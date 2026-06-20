# Sectograph Events — companion watchapp

A separate Pebble **watchapp** (its own UUID) that complements the Sectograph
watchface. Watchfaces receive no button input, so the interactive calendar
features live here.

## What it does (prototype, pending device test)

- Fetches today's events from an ICS calendar URL (same approach as the
  watchface; recurring events handled for today).
- Shows them in a scrollable **menu** (title + time). Select an event to open a
  **detail view** (title, time, location) with Up/Down to scroll.

## What it does NOT do yet

- **Quick-create / RSVP / time-blocking** require calendar *write* access
  (Google Calendar API via OAuth, or CalDAV). ICS is read-only, so these are a
  later milestone. The detail view notes this rather than faking it.

## Setup

This is a **separate project** from the watchface — build/install it on its own
(import the `companion-app/` folder into CloudPebble as a new project, or
`pebble build` from inside this directory). It appears in the watch launcher as
**"Sectograph Events"**, alongside the Sectograph watchface.

Because it has its own settings storage, enter the **ICS URL again** here in its
settings (separate from the watchface's).

## Files

- `src/c/main.c` — MenuLayer of events + detail window; AppMessage receiver.
- `src/pkjs/index.js` — Clay config (ICS URL) + ICS fetch/parse + sequential
  send of `KEY_COUNT` then per-event `KEY_INDEX`/`KEY_TITLE`/`KEY_TIME`/`KEY_LOC`.
- `package.json` — watchapp manifest (UUID `b2c3d4e5-…`, `watchface: false`).
