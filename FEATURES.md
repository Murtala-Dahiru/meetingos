# Features

State on 26 December 2026. **Verified** means a real request, a browser run or a test on a real Postgres proved it. **Not proven** means the code and its tests exist, but the real outside service never answered.

| Module | Verified | Not proven, partial or missing |
|---|---|---|
| Public site | Landing, legal drafts, support, not-found page | Legal texts need a lawyer; no contact address |
| Accounts | Sign-up, sign-in, reset, two-step sign-in, ending other sessions, deleting an account | Delivery of the emails (links were made with the admin key). No sign-in with Google or Microsoft, no single sign-on |
| Setup | Three steps, resumable, phone and desktop | |
| Home | What needs you, next meeting, today, layout choices | Dismissed suggestions are remembered per device |
| Inbox | Reading, sorting, search, drafts, snoozing, follow-ups, scheduled sending, files and labels with the sample mailbox | Gmail and Outlook. Drafts aren't shared with the provider |
| Communicate | Direct messages, channels, threads, files, presence, search, calls between browsers | Push while closed; phones and Safari |
| Calendar | Events, repeats, time zones, reminders, conflicts, free/busy for colleagues | Google and Outlook sync |
| Booking | Public pages, holds, changes and cancellation by the guest, organization pages | Emails to guests; Zoom |
| Meetings | Rooms, waiting room, guests without account, sound, video, screen sharing, agenda, notes, whiteboard, decisions, actions, polls, documents | Real recordings (only storing and serving is tested), transcripts by a server, more than a few people in one call, people on different networks |
| Intelligence | Search in your own records with access checks, memory on or off, honest message without a provider | Every AI answer: no provider is set up |
| People | One profile for each person, history, notes, follow-ups, merging and separating, import from a file, colleagues, connections | Reading address books from Google and Outlook |
| Settings | Profile, appearance, language and time, accessibility, notifications, security, devices | |
| Organization | Members, roles, teams, invitations, rules, activity log, ownership transfer, deletion | Requiring two-step sign-in. No plans or payments |

Nothing in the app shows invented data as real. The sample mailbox and calendar are labelled and only exist with demo mode or in development.
