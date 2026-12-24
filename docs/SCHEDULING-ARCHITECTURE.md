# Intelligent scheduling: architecture and plan

23 December 2026. Written after reading the repository, before changing it.

## What already existed

Phase 3 had already built a personal booking engine, so this work extends it.

| Area | Where | State before this work |
|---|---|---|
| Event types | `MeetingType` | Name, address, length, hours, questions, notice rules, on/off |
| Availability | `AvailabilityProfile`, `AvailabilityRule`, `AvailabilityException`, `src/lib/server/availability/engine.ts` | Complete; pure and tested, including clock changes |
| Booking | `Booking`, `src/lib/server/booking/service.ts` | Book, reschedule, cancel; one lock per host prevents double booking |
| Calendar | `CalendarEvent`, `src/lib/server/calendar/*` | Google and Outlook adapters, sync, push with retry |
| Meetings | `MeetingRecord`, one per calendar event | Canonical; bookings already created one |
| People | `Contact`, `ContactIdentity` | Canonical; bookings did not link to it |
| Notifications and mail | `Notification`, `sendCalendarMail` | Host notifications; guest mail through the host's own mailbox |
| Background work | `/api/calendar/cron` | Reminders, sync |

Missing: Zoom, approval, no-show, recovery of failed steps, guest reminders, link
visibility and expiry, per-link limits, a place to see bookings, analytics, booking
context in the Meeting Passport, and rate limits that hold across server instances.

## Provider decision

**MeetingOS keeps its own engine and connects to providers directly.**

| | Cal.com API v2 | Calendar service (Nylas, Cronofy) | Direct (chosen) |
|---|---|---|---|
| Many independent hosts | Managed users belong to the deprecated Platform product, closed to new signups since 15 December 2025. An API key serves one account | Yes | Yes, one OAuth grant per host |
| Who owns booking data | Cal.com | MeetingOS | MeetingOS |
| Cost | Hosts would each need a Cal.com account | Per connected account | None beyond the providers |
| Fit with what exists | Replaces a tested engine | Replaces two working adapters | Extends both |

A calendar service stays possible later: it would be one more `CalendarAdapter`.

## How the pieces connect

```
Public page  /book/<host>/<link>
   -> booking service (one transaction, one lock per host)
        Booking ---- CalendarEvent ---- MeetingRecord (Meeting Passport)
                         |    \------- EventParticipant -> Contact (People)
                         |---- EventConference   (Zoom meeting, retried until it exists)
                         \---- CalendarProviderMapping (Google/Outlook, retried)
        BookingMessage   (every guest mail: due, sent, failed, retried)
```

- A **booking** is the scheduling transaction. The **meeting record** is the conversation. They meet at the calendar event, as before.
- **Zoom belongs to the event, not the booking**, so ordinary calendar events can use it too.
- Management lives at `/calendar/scheduling`, inside the Calendar module. `/settings/scheduling` leads there. No new module.

## Booking states

```
pending --approve--> confirmed --reschedule--> rescheduled (a new confirmed row follows)
   |                     |----cancel-----> cancelled
   |--decline--> declined |----no-show----> no-show (can be undone)
   \--start passes--> expired
```

A pending request holds its time. Conferencing has its own state (`pending`, `ready`,
`failed`). A guest never sees a link, or the claim that one exists, before `ready`.

## Failure handling

| Failure | What happens |
|---|---|
| Zoom is down or refuses | The time stays booked, the guest is told the link will follow, the host is notified, and it is retried with growing pauses. The link is mailed when it exists |
| Zoom access withdrawn | Connection marked "reconnect"; provisioning resumes after reconnecting |
| Calendar push fails | Existing push queue retries |
| Mail fails | `BookingMessage` keeps the reason and retries |
| Same request twice | The idempotency key returns the first booking |
| Two guests, one time | The lock lets one through |

## Phases

1. Schema (additive migration), engine limits, state machine.
2. Zoom connection, provisioning, webhook.
3. Host pages in Calendar; public pages for each link.
4. Passport, People, planner.
5. Guest messages, reminders, recovery.
6. Tests, browser checks, report.

Team scheduling (round robin, collective) is not built. `Booking.organizerUserId` and
`MeetingType.userId` are separate columns, so a type with several hosts can be added
without changing existing bookings.

## Sources

- [Cal.com API v2 introduction](https://cal.com/docs/api-reference/v2/introduction)
- [Zoom OAuth](https://developers.zoom.us/docs/integrations/oauth/), [granular scopes](https://developers.zoom.us/docs/integrations/oauth-scopes-granular/), [webhooks](https://developers.zoom.us/docs/api/webhooks/), [meetings API](https://developers.zoom.us/docs/api/meetings/)
