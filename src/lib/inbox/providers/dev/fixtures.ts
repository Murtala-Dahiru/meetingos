import type {
  AdapterAttachment,
  AdapterMessage,
  AdapterParticipant,
  AdapterThread,
} from "@/lib/inbox/providers/types";

/**
 * Development mailbox fixtures — EXPLICITLY LABELED SAMPLE DATA (Part 9).
 *
 * This content only ever enters the system through the "Development mailbox"
 * provider, which every surface marks with an isDevelopment flag and a DEV
 * chip. It is never presented as a real Gmail/Outlook connection, and no
 * fixture is ever shown as live user data outside a development account.
 *
 * Timestamps are offsets from the moment the mailbox is materialized, so the
 * sample data always looks current. Seed states (read/starred/archived/
 * snoozed) are part of the fixture — they demonstrate list states without
 * fabricating user actions after connect.
 */

export interface DevOwner {
  name: string;
  email: string;
}

export interface DevSeedState {
  isRead: boolean;
  isStarred: boolean;
  isArchived: boolean;
  /** Minutes from materialization; null = not snoozed. */
  snoozedUntilOffsetMinutes: number | null;
}

interface FixtureMessage {
  key: string;
  from: "owner" | { name: string; email: string };
  to: "owner" | { name: string; email: string };
  cc?: { name: string; email: string }[];
  offsetMinutes: number;
  bodyPlain: string;
  bodyHtml?: string;
  attachments?: Array<Omit<AdapterAttachment, "isInline" | "contentId"> & { isInline?: boolean; contentId?: string }>;
}

interface FixtureThread {
  key: string;
  subject: string;
  folder: "inbox" | "sent";
  counterparty: { name: string; email: string };
  seed: DevSeedState;
  messages: FixtureMessage[];
}

/* The 96×48 indigo PNG (real image, generated for this fixture). */
const LUMEN_LOGO_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAGAAAAAwCAYAAADuFn/PAAAAYklEQVR42u3RMQEAMAjAsDFxe+dfADpAAidPKqGJ/7KO1roWAAAgAAAEAIAAABAAAAIAQAAABAAAAIAQAAACAAAAQAgAAAEAIAAABAAAAIAQAAABAAAAIAQAAACAAAAQAgAAAEAIAAABAAAAIAQAAAaK4BU5oC2dTIhTAAAAAASUVORK5CYII=";

const SECURITY_CSV = [
  "Section,Question,Answer",
  "Data residency,Where is customer data stored and processed?,",
  "Encryption,Is data encrypted in transit (TLS 1.2+) and at rest?,",
  "Access control,Do you enforce SSO and MFA for administrative access?,",
  "Audit,Are administrative actions logged and reviewable?,",
  "Subprocessors,Which subprocessors process customer data?,",
  "Retention,What is your data retention and deletion policy?,",
  "Incidents,What is your security incident notification SLA?,",
  "Compliance,Do you hold SOC 2 Type II or ISO 27001?,",
].join("\n");

const DECK_OUTLINE_MD = [
  "# Lumen Analytics — Q1 Review Deck (outline)",
  "",
  "1. Executive summary — three wins, one risk",
  "2. Northstar metrics: WAU, activation rate, NRR",
  "3. Segment deep-dive: mid-market vs enterprise",
  "4. Churn post-mortem: the March onboarding cohort",
  "5. Roadmap preview — H1 themes",
  "6. Asks: headcount, pricing experiment approval",
].join("\n");

/* ─── Fixture people ──────────────────────────────────────────────────────── */

const PEOPLE = {
  sarah: { name: "Sarah Chen", email: "sarah.chen@meridianhealth.com" },
  david: { name: "David Okafor", email: "d.okafor@northwind-logistics.com" },
  priya: { name: "Priya Sharma", email: "priya.sharma@meetingos.dev" },
  marcus: { name: "Marcus Webb", email: "m.webb@atlas-mfg.com" },
  elena: { name: "Elena Fischer", email: "e.fischer@fischer-braun.de" },
  james: { name: "James Park", email: "james.park@vectorsearch.co" },
  ava: { name: "Ava Thompson", email: "ava@lumenanalytics.io" },
  tomas: { name: "Tomás Rivera", email: "tomas.rivera@meetingos.dev" },
  kenji: { name: "Kenji Watanabe", email: "watanabe@sakuralabs.jp" },
  linkedin: { name: "LinkedIn", email: "security-noreply@linkedin.com" },
  atlassian: { name: "Atlassian", email: "noreply@atlassian.com" },
  lumen: { name: "Lumen Analytics", email: "updates@lumenanalytics.io" },
} as const;

/* ─── Fixture threads ─────────────────────────────────────────────────────── */

const FIXTURES: FixtureThread[] = [
  {
    key: "meridian-proposal",
    subject: "Meridian pilot — revised proposal before the board review",
    folder: "inbox",
    counterparty: PEOPLE.sarah,
    seed: { isRead: false, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.sarah,
        to: "owner",
        offsetMinutes: -60 * 26,
        bodyPlain: [
          "Hi,",
          "",
          "The board packet goes out Thursday, so I need the revised pilot proposal by Wednesday noon at the latest — the committee reads it before we meet.",
          "",
          "Two changes from the version you sent: the phased pricing (we'd like the 12-month option highlighted), and a one-page summary of data-handling for their compliance review.",
          "",
          "Can you get both to me before Wednesday?",
          "",
          "Sarah",
          "Sarah Chen · VP Product, Meridian Health",
        ].join("\n"),
      },
      {
        key: "m2",
        from: PEOPLE.sarah,
        to: "owner",
        offsetMinutes: -60 * 3,
        bodyPlain: [
          "Following up on this — the proposal is the last missing piece of the board packet.",
          "",
          "If Wednesday noon is tight, tell me today and I'll ask for Thursday morning instead. Which works?",
          "",
          "Sarah",
        ].join("\n"),
      },
    ],
  },
  {
    key: "northwind-security",
    subject: "Security questionnaire — Northwind vendor review (attached)",
    folder: "inbox",
    counterparty: PEOPLE.david,
    seed: { isRead: false, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.david,
        to: "owner",
        offsetMinutes: -60 * 5,
        bodyPlain: [
          "Hello,",
          "",
          "We're completing vendor review for the logistics platform shortlist. Could you fill in the attached security questionnaire and return it this week?",
          "",
          "Procurement won't advance us to the pilot stage without it, so the sooner the better.",
          "",
          "Best regards,",
          "David Okafor — CTO, Northwind Logistics",
        ].join("\n"),
        attachments: [
          {
            filename: "northwind-security-questionnaire.csv",
            mimeType: "text/csv",
            contentBase64: Buffer.from(SECURITY_CSV).toString("base64"),
          },
        ],
      },
    ],
  },
  {
    key: "atlas-negotiation",
    subject: "Atlas Manufacturing — contract terms for the rollout",
    folder: "inbox",
    counterparty: PEOPLE.marcus,
    seed: { isRead: true, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.marcus,
        to: "owner",
        offsetMinutes: -60 * 24 * 9,
        bodyPlain: [
          "Hi,",
          "",
          "Legal reviewed your master services agreement. Overall it's clean, but they have concerns about section 7 (liability cap) and the auto-renewal clause.",
          "",
          "Can we get on a call this week to walk through the redlines?",
          "",
          "Marcus Webb",
          "Procurement, Atlas Manufacturing",
        ].join("\n"),
      },
      {
        key: "m2",
        from: "owner",
        to: PEOPLE.marcus,
        offsetMinutes: -60 * 24 * 8.5,
        bodyPlain: [
          "Marcus,",
          "",
          "Happy to walk through the redlines. On the liability cap: our standard is 12 months of fees, but for rollouts above 500 seats we can discuss a super-cap tied to the contract value.",
          "",
          "Auto-renewal: we can move to a 90-day opt-out window instead of automatic renewal if that helps legal sign off.",
          "",
          "Does Thursday 2pm your time work for 30 minutes?",
        ].join("\n"),
      },
      {
        key: "m3",
        from: PEOPLE.marcus,
        to: "owner",
        offsetMinutes: -60 * 24 * 8,
        bodyPlain: [
          "Thursday 2pm works. I'll bring our counsel.",
          "",
          "One more item: the rollout timeline assumes staging access by the 1st. Is that realistic on your side?",
        ].join("\n"),
      },
      {
        key: "m4",
        from: "owner",
        to: PEOPLE.marcus,
        offsetMinutes: -60 * 24 * 7.6,
        bodyPlain: [
          "Staging by the 1st is realistic if we sign by the 22nd. I'll hold an implementation engineer for that week.",
        ].join("\n"),
      },
      {
        key: "m5",
        from: PEOPLE.marcus,
        to: "owner",
        offsetMinutes: -60 * 24 * 2,
        bodyPlain: [
          "Good news — legal accepted the 90-day opt-out and the super-cap concept. They're redrafting section 7 now.",
          "",
          "Target for signature: the 21st. Please send the updated order form with the 480-seat count so procurement can raise the PO.",
        ].join("\n"),
      },
      {
        key: "m6",
        from: "owner",
        to: PEOPLE.marcus,
        offsetMinutes: -60 * 20,
        bodyPlain: [
          "Great progress. Order form with 480 seats attached in the shared drive — I'll email the final version once legal sends the redraft.",
          "",
          "One clarification for procurement: the PO should reference the MSA version 2.3, not the pilot SOW.",
        ].join("\n"),
      },
    ],
  },
  {
    key: "fischer-quotation",
    subject: "Angebot Nachbestellung — Quotation for the follow-up order",
    folder: "inbox",
    counterparty: PEOPLE.elena,
    seed: { isRead: false, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.elena,
        to: "owner",
        offsetMinutes: -60 * 29,
        bodyPlain: [
          "Guten Tag,",
          "",
          "wie besprochen sende ich Ihnen die Spezifikation für die Nachbestellung. Wir benötigen die Komponenten bis Ende des Monats — ist das lieferbar?",
          "",
          "Außerdem: Können Sie uns den Rabatt von 8 % für die Folgebestätigung bestätigen?",
          "",
          "Mit freundlichen Grüßen,",
          "Elena Fischer — Geschäftsführung, Fischer & Braun GmbH",
          "Münchener Straße 12, 80331 München",
        ].join("\n"),
      },
    ],
  },
  {
    key: "design-system-rfc",
    subject: "RFC: design tokens for the partner portal",
    folder: "inbox",
    counterparty: PEOPLE.priya,
    seed: { isRead: true, isStarred: true, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.priya,
        to: "owner",
        cc: [PEOPLE.tomas],
        offsetMinutes: -60 * 50,
        bodyPlain: [
          "Hi,",
          "",
          "Draft RFC for the partner portal token system is ready. The key question for you: do we mirror the main workspace palette or diverge for the marketing surfaces?",
          "",
          "My recommendation: same brand ramp, denser neutrals. Tomás has context on the portal components.",
          "",
          "Priya",
        ].join("\n"),
      },
    ],
  },
  {
    key: "lumen-newsletter",
    subject: "Lumen Analytics Q4 product updates",
    folder: "inbox",
    counterparty: PEOPLE.lumen,
    seed: { isRead: true, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.lumen,
        to: "owner",
        offsetMinutes: -60 * 40,
        bodyHtml: [
          '<div style="font-family: sans-serif;">',
          '<p><img src="cid:lumen-logo" alt="Lumen Analytics" width="96" height="48"></p>',
          "<h3>Q4 updates</h3>",
          "<p>This quarter we shipped <strong>self-serve cohorts</strong>, <em>attribute drill-downs</em>, and the new <a href=\"https://lumenanalytics.io/changelog\">changelog</a>.</p>",
          "<ul><li>Cohort builder — no SQL required</li><li>Drill-downs on every chart</li><li>SCIM provisioning (beta)</li></ul>",
          "<p>Join the <a href=\"https://lumenanalytics.io/webinar\">Q4 webinar</a> on Thursday.</p>",
          "<p style=\"color:#64748b;font-size:12px;\">You are receiving this because you have a Lumen account. <a href=\"https://lumenanalytics.io/unsubscribe\">Unsubscribe</a></p>",
          "</div>",
        ].join(""),
        bodyPlain: "Lumen Analytics Q4 updates: self-serve cohorts, attribute drill-downs, SCIM provisioning beta. Join the Q4 webinar on Thursday.",
        attachments: [
          {
            filename: "lumen-logo.png",
            mimeType: "image/png",
            contentBase64: LUMEN_LOGO_PNG,
            isInline: true,
            contentId: "lumen-logo",
          },
        ],
      },
    ],
  },
  {
    key: "lumen-deck-promise",
    subject: "Q1 review deck for the board offsite",
    folder: "inbox",
    counterparty: PEOPLE.ava,
    seed: { isRead: true, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.ava,
        to: "owner",
        offsetMinutes: -60 * 24 * 4,
        bodyPlain: [
          "The board offsite is in two weeks and you're presenting the product review.",
          "",
          "Last quarter's deck worked well — same structure this time? I can book 30 minutes to prep if useful.",
          "",
          "Ava",
        ].join("\n"),
      },
      {
        key: "m2",
        from: "owner",
        to: PEOPLE.ava,
        offsetMinutes: -60 * 24 * 3.7,
        bodyPlain: [
          "Same structure, yes. I'll send you the draft deck by Friday so you can pressure-test the numbers before it goes to the board.",
          "",
          "Prep call would help — grab 30 minutes with me early next week.",
        ].join("\n"),
        attachments: [
          {
            filename: "q1-review-deck-outline.md",
            mimeType: "text/markdown",
            contentBase64: Buffer.from(DECK_OUTLINE_MD).toString("base64"),
          },
        ],
      },
    ],
  },
  {
    key: "tomas-renewal",
    subject: "Renewal date for the team workspace",
    folder: "sent",
    counterparty: PEOPLE.tomas,
    seed: { isRead: true, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: "owner",
        to: PEOPLE.tomas,
        offsetMinutes: -60 * 24 * 5,
        bodyPlain: [
          "Tomás,",
          "",
          "When exactly does our team workspace renewal hit — the 1st or the 15th? I need the date for the budget planning sheet, and whether the price changes with the new headcount.",
          "",
          "Thanks!",
        ].join("\n"),
      },
    ],
  },
  {
    key: "linkedin-notice",
    subject: "You appeared in 9 searches this week",
    folder: "inbox",
    counterparty: PEOPLE.linkedin,
    seed: { isRead: false, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.linkedin,
        to: "owner",
        offsetMinutes: -60 * 8,
        bodyPlain: "You appeared in 9 searches this week. See who's looking at your profile with Premium.",
      },
    ],
  },
  {
    key: "atlassian-notice",
    subject: "Your Jira site maintenance window",
    folder: "inbox",
    counterparty: PEOPLE.atlassian,
    seed: { isRead: true, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.atlassian,
        to: "owner",
        offsetMinutes: -60 * 31,
        bodyPlain: "Scheduled maintenance on your Jira site this Sunday, 02:00–04:00 UTC. No action required.",
      },
    ],
  },
  {
    key: "sent-atlas-proposal",
    subject: "Atlas Manufacturing — pilot proposal (v1)",
    folder: "sent",
    counterparty: PEOPLE.marcus,
    seed: { isRead: true, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: "owner",
        to: PEOPLE.marcus,
        offsetMinutes: -60 * 24 * 12,
        bodyPlain: [
          "Marcus,",
          "",
          "Attached the pilot proposal we discussed — 6 weeks, two plants, with the success criteria we agreed on the call.",
          "",
          "Looking forward to getting the rollout moving.",
        ].join("\n"),
      },
    ],
  },
  {
    key: "travel-receipts",
    subject: "Your trip receipts — Berlin, Nov 3–5",
    folder: "inbox",
    counterparty: { name: "Travel Desk", email: "itinerary@travel-partner.example" },
    seed: { isRead: true, isStarred: false, isArchived: true, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: { name: "Travel Desk", email: "itinerary@travel-partner.example" },
        to: "owner",
        offsetMinutes: -60 * 24 * 10,
        bodyPlain: "Receipts for your Berlin trip (Nov 3–5): hotel, rail, and meal charges are attached to your expense profile.",
      },
    ],
  },
  {
    key: "saa-conference-cfp",
    subject: "SAA Conference 2027 — call for proposals closes soon",
    folder: "inbox",
    counterparty: { name: "SAA Conference", email: "cfp@saa-conference.example" },
    seed: { isRead: true, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: 60 * 24 * 2 },
    messages: [
      {
        key: "m1",
        from: { name: "SAA Conference", email: "cfp@saa-conference.example" },
        to: "owner",
        offsetMinutes: -60 * 24 * 6,
        bodyPlain: "The call for proposals for SAA Conference 2027 closes in three weeks. Submissions are 400-word abstracts plus speaker bios.",
      },
    ],
  },
  {
    key: "kenji-webinar",
    subject: "Joint webinar planning — 共同ウェビナーの件",
    folder: "inbox",
    counterparty: PEOPLE.kenji,
    seed: { isRead: false, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.kenji,
        to: "owner",
        offsetMinutes: -60 * 4.5,
        bodyPlain: [
          "Watanabeです。お世話になっております。",
          "",
          "共同ウェビナーの件、11月20日 10:00 (JST) はいかがでしょうか？ 60分の枠で、前半30分を製品デモ、後半をQ&Aにしたいと考えています。",
          "",
          "Could you confirm the 20th at 10:00 JST works on your side, and share the demo outline by then?",
          "",
          "佐倉ラボ株式会社 · 渡辺 健二",
        ].join("\n"),
      },
    ],
  },
  {
    key: "james-role",
    subject: "VP Engineering role at Vector Search — interested?",
    folder: "inbox",
    counterparty: PEOPLE.james,
    seed: { isRead: false, isStarred: false, isArchived: false, snoozedUntilOffsetMinutes: null },
    messages: [
      {
        key: "m1",
        from: PEOPLE.james,
        to: "owner",
        offsetMinutes: -60 * 13,
        bodyPlain: [
          "Hi,",
          "",
          "I recruit for Vector Search — we're opening a VP Engineering role and your background came up in my research.",
          "",
          "Comp is 300–360k plus equity. Worth a 20-minute intro call this week or next?",
          "",
          "James Park, Vector Search Talent",
        ].join("\n"),
      },
    ],
  },
];

/* ─── Simulated incoming messages (development tool) ──────────────────────── */

export interface IncomingTemplate {
  key: string;
  from: { name: string; email: string };
  subject: string;
  bodyPlain: string;
}

export const INCOMING_TEMPLATES: IncomingTemplate[] = [
  {
    key: "meridian-followup",
    from: PEOPLE.sarah,
    subject: "Re: Meridian pilot — revised proposal before the board review",
    bodyPlain: "Just checking again on the revised proposal — the board packet locks tomorrow at noon. Can you confirm you'll make it?",
  },
  {
    key: "atlas-po",
    from: PEOPLE.marcus,
    subject: "Re: Atlas Manufacturing — contract terms for the rollout",
    bodyPlain: "Legal sent the redraft of section 7. Once you countersign, procurement will raise the PO today. Please review when you can.",
  },
  {
    key: "david-reminder",
    from: PEOPLE.david,
    subject: "Re: Security questionnaire — Northwind vendor review (attached)",
    bodyPlain: "Quick reminder on the questionnaire — our vendor review meeting is Monday morning. Could you return it before then?",
  },
  {
    key: "priya-review",
    from: PEOPLE.priya,
    subject: "Re: RFC: design tokens for the partner portal",
    bodyPlain: "The RFC comment period closes tomorrow — do you have a position on the palette question so I can note the decision?",
  },
  {
    key: "ava-prep",
    from: PEOPLE.ava,
    subject: "Re: Q1 review deck for the board offsite",
    bodyPlain: "Prep call: does Tuesday 9:00 work? Also, the board asked for the churn post-mortem to lead the deck.",
  },
];

/* ─── Materialization ─────────────────────────────────────────────────────── */

function participant(
  person: "owner" | { name: string; email: string },
  owner: DevOwner,
): AdapterParticipant {
  if (person === "owner") return { name: owner.name, email: owner.email };
  return person;
}

export interface MaterializedMailbox {
  threads: AdapterThread[];
  /** Seed InboxState per fixture thread key. */
  seeds: Record<string, DevSeedState>;
}

/**
 * Builds the initial remote mailbox for a freshly connected development
 * account: fixture threads with timestamps relative to `now`.
 */
export function materializeDevMailbox(owner: DevOwner, now: Date): MaterializedMailbox {
  const threads: AdapterThread[] = FIXTURES.map((fixture) => {
    const messages: AdapterMessage[] = fixture.messages.map((message) => {
      const sentAt = new Date(now.getTime() + message.offsetMinutes * 60_000);
      const headerId = `<${fixture.key}-${message.key}@dev.meetingos.local>`;
      const attachments = (message.attachments ?? []).map((attachment) => ({
        filename: attachment.filename,
        mimeType: attachment.mimeType,
        contentBase64: attachment.contentBase64,
        isInline: attachment.isInline ?? false,
        contentId: attachment.contentId,
      }));
      return {
        externalId: `dev-msg-${fixture.key}-${message.key}`,
        headerMessageId: headerId,
        inReplyToHeader: undefined,
        sentAt: sentAt.toISOString(),
        from: participant(message.from, owner),
        to: [participant(message.to, owner)],
        cc: message.cc ?? [],
        subject: fixture.subject,
        bodyPlain: message.bodyPlain,
        bodyHtml: message.bodyHtml,
        snippet: message.bodyPlain.replace(/\s+/g, " ").trim().slice(0, 180),
        attachments,
      };
    });

    // Chain reply headers so threading reads correctly in the reader.
    for (let index = 1; index < messages.length; index += 1) {
      messages[index]!.inReplyToHeader = messages[index - 1]!.headerMessageId;
    }

    return {
      externalId: `dev-thread-${fixture.key}`,
      subject: fixture.subject,
      folder: fixture.folder,
      counterparty: fixture.counterparty,
      messages,
      version: "1",
      revision: 1,
    } satisfies AdapterThread;
  });

  const seeds: Record<string, DevSeedState> = {};
  for (const fixture of FIXTURES) {
    seeds[fixture.key] = fixture.seed;
  }

  return { threads, seeds };
}
