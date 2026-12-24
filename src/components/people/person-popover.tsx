"use client";

import * as React from "react";
import Link from "next/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowUpRight, Building2, Globe, Mail, MapPin, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerCloseButton, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { personHref, type PersonCard } from "@/lib/people/identity";
import { cn } from "@/lib/utils";
import { ConnectDialog, OrgInviteDialog } from "./invite-dialogs";
import { PersonActionBar, type PersonDialog } from "./person-actions";
import { PersonIdentity } from "./person-identity";
import { refreshPeople, usePersonCard, usePersonContext, type CardEntry } from "./person-store";
import { Day, linkClass, PersonMark, TextLink } from "./shared";

/**
 * A person's name or picture that opens their profile card, anywhere.
 *
 * `person` is `u_<account id>`, `@username`, a contact id, `s_<shared contact
 * id>` or an email address. The server answers for the signed-in viewer, so
 * the same trigger may show a full card to one and only a name to another.
 * Renders a real button: don't put it inside another button or a link.
 */
export function PersonTrigger({ person, name, label, className, tabIndex, children }: { person: string; name: string; label?: string; className?: string; tabIndex?: number; children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const [panel, setPanel] = React.useState(false);
  const [dialog, setDialog] = React.useState<PersonDialog | null>(null);
  const [mobile, setMobile] = React.useState(false);
  const button = React.useRef<HTMLButtonElement>(null);
  const hover = React.useRef(0);
  const { entry, prefetch } = usePersonCard(person, name, open || panel || dialog !== null);
  const card = entry && "card" in entry ? entry.card : null;
  React.useEffect(() => () => window.clearTimeout(hover.current), []);

  const change = (next: boolean) => {
    if (next) setMobile(window.matchMedia("(max-width: 639px)").matches);
    setOpen(next);
  };
  const leave = () => {
    setOpen(false);
    setPanel(false);
  };
  /** Opens after the card is gone, so focus goes to the new surface and later back to the name. */
  const ask = (next: PersonDialog) => {
    leave();
    setDialog(next);
  };
  const back = (event: Event) => {
    event.preventDefault();
    button.current?.focus({ preventScroll: true });
  };
  const body = <CardBody name={name} entry={entry} onLeave={leave} onDialog={ask} onOpenProfile={() => { setOpen(false); setPanel(true); }} />;
  // Clicks and keys in the card must not reach the row or message around the trigger.
  const contain = { onClick: (event: React.SyntheticEvent) => event.stopPropagation(), onKeyDown: (event: React.SyntheticEvent) => event.stopPropagation(), onPointerDown: (event: React.SyntheticEvent) => event.stopPropagation() };

  return (
    <>
      <Popover open={open} onOpenChange={change}>
        <PopoverTrigger asChild>
          <button
            ref={button}
            type="button"
            tabIndex={tabIndex}
            aria-label={label ?? `About ${name}`}
            className={cn("rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60", className)}
            onClick={(event) => event.stopPropagation()}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") hover.current = window.setTimeout(prefetch, 120);
            }}
            onPointerLeave={() => window.clearTimeout(hover.current)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") event.stopPropagation();
            }}
          >
            {children}
          </button>
        </PopoverTrigger>
        {open && !mobile ? (
          <PopoverContent
            align="start"
            aria-label={`About ${name}`}
            className="z-[60] max-h-[var(--radix-popover-content-available-height)] w-[22rem] overflow-y-auto p-4"
            onOpenAutoFocus={(event) => {
              event.preventDefault();
              (event.currentTarget as HTMLElement).focus({ preventScroll: true });
            }}
            {...contain}
          >
            {body}
          </PopoverContent>
        ) : null}
      </Popover>

      {mobile ? (
        <DialogPrimitive.Root open={open} onOpenChange={change}>
          <DialogPrimitive.Portal>
            <DialogPrimitive.Overlay className="fixed inset-0 z-[60] animate-fade-in bg-inverse/45" onClick={contain.onClick} />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                (event.currentTarget as HTMLElement).focus({ preventScroll: true });
              }}
              onCloseAutoFocus={back}
              className="fixed inset-x-0 bottom-0 z-[60] max-h-[85svh] animate-slide-up overflow-y-auto rounded-t-2xl border-t bg-elevated p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-xl outline-none"
              {...contain}
            >
              <DialogPrimitive.Title className="sr-only">About {name}</DialogPrimitive.Title>
              <span aria-hidden="true" className="mx-auto mb-3 block h-1 w-9 rounded-full bg-border-strong" />
              {body}
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
      ) : null}

      {panel ? <div className="contents" {...contain}><ProfilePanel name={name} entry={entry} onClose={() => { setPanel(false); window.setTimeout(() => button.current?.focus({ preventScroll: true })); }} onLeave={leave} onDialog={ask} /></div> : null}
      {dialog && card ? <div className="contents" {...contain}><PersonDialogs card={card} dialog={dialog} onClose={() => { setDialog(null); window.setTimeout(() => button.current?.focus({ preventScroll: true })); }} /></div> : null}
    </>
  );
}

export function PersonDialogs({ card, dialog, onClose }: { card: PersonCard; dialog: PersonDialog; onClose: () => void }) {
  return dialog === "connect" ? <ConnectDialog person={card.ref} name={card.name} email={card.email} onClose={onClose} /> : <OrgInviteDialog org={dialog.inviteTo} name={card.name} email={card.email!} onClose={onClose} />;
}

/** No card: only the name the page already shows, and nothing about whether an account exists. */
function NoCard({ name, entry }: { name: string; entry: CardEntry | null }) {
  return (
    <div className="flex items-start gap-3.5">
      <PersonMark name={name} size="xl" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-[15px] font-semibold leading-5 text-foreground">{name}</p>
        {entry === null ? (
          <div role="status" aria-label="Loading profile" className="mt-2 space-y-2"><span className="block h-3 w-2/3 animate-pulse rounded bg-surface-strong" /><span className="block h-3 w-1/2 animate-pulse rounded bg-surface-strong" /></div>
        ) : "error" in entry ? (
          <div role="alert" className="mt-1 text-[13px] text-muted-foreground">{entry.error}<Button size="xs" variant="outline" className="mt-2 flex" onClick={refreshPeople}>Try again</Button></div>
        ) : <p className="mt-1 text-[13px] text-muted-foreground">No profile you can open.</p>}
      </div>
    </div>
  );
}

function CardBody({ name, entry, onLeave, onDialog, onOpenProfile }: { name: string; entry: CardEntry | null; onLeave: () => void; onDialog: (dialog: PersonDialog) => void; onOpenProfile: () => void }) {
  const card = entry && "card" in entry ? entry.card : null;
  const context = usePersonContext(card && !card.isSelf && card.can.open ? card.ref : null);
  if (!card) return <NoCard name={name} entry={entry} />;
  return (
    <div className="animate-fade-in">
      <PersonIdentity card={card} heading="p" />
      {card.headline ? <p className="mt-3 line-clamp-3 break-words text-[13px] leading-5 text-foreground">{card.headline}</p> : null}
      <SharedOrgs card={card} className="mt-3" />
      {context && (context.last || context.next || context.openCommitments > 0) ? <ContextLines context={context} card={card} onLeave={onLeave} className="mt-3 border-t pt-2.5" /> : null}
      <PersonActionBar card={card} onLeave={onLeave} onDialog={onDialog} className="mt-4" />
      {card.can.open ? <Button size="sm" variant="ghost" className="mt-2 w-full" onClick={onOpenProfile}>View profile</Button> : null}
    </div>
  );
}

/** Organizations and teams both belong to. */
export function SharedOrgs({ card, className }: { card: PersonCard; className?: string }) {
  if (card.sharedOrgs.length === 0 || card.isSelf) return null;
  return (
    <ul className={cn("space-y-1", className)}>
      {card.sharedOrgs.slice(0, 3).map((org) => (
        <li key={org.id} className="flex items-start gap-2 text-[13px] text-muted-foreground"><Building2 className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{org.name}{org.teams.length ? `, ${org.teams.join(", ")}` : ""}</span></li>
      ))}
    </ul>
  );
}

function ContextLines({ context, card, onLeave, className }: { context: NonNullable<ReturnType<typeof usePersonContext>>; card: PersonCard; onLeave: () => void; className?: string }) {
  const row = "flex items-baseline justify-between gap-4 py-1 text-[13px]";
  return (
    <dl className={className}>
      {context.last ? <div className={row}><dt className="shrink-0 text-muted-foreground">Last contact</dt><dd className="min-w-0 truncate"><TextLink href={context.last.href} onClick={onLeave} title={context.last.title}><Day iso={context.last.at} /></TextLink></dd></div> : null}
      {context.next ? <div className={row}><dt className="shrink-0 text-muted-foreground">Next meeting</dt><dd className="min-w-0 truncate"><TextLink href={context.next.href} onClick={onLeave} title={context.next.title}><Day iso={context.next.startUtc} time /></TextLink></dd></div> : null}
      {context.openCommitments > 0 ? <div className={row}><dt className="shrink-0 text-muted-foreground">Open between you</dt><dd><TextLink href={`${personHref(card.ref)}?tab=commitments`} onClick={onLeave}>{context.openCommitments}</TextLink></dd></div> : null}
    </dl>
  );
}

/** Ways to reach a person, as far as the viewer may know them. */
export function ReachList({ card, className }: { card: PersonCard; className?: string }) {
  const rows = [
    card.email ? { icon: Mail, label: "Email", text: card.email, href: null } : null,
    card.phone ? { icon: Phone, label: "Phone", text: card.phone, href: `tel:${card.phone.replace(/[^\d+]/g, "")}` } : null,
    card.location ? { icon: MapPin, label: "Location", text: card.location, href: null } : null,
    card.website ? { icon: Globe, label: "Website", text: card.website.replace(/^https?:\/\//, "").replace(/\/$/, ""), href: card.website } : null,
  ].filter((row) => row !== null);
  if (rows.length === 0) return null;
  return (
    <ul className={cn("space-y-2", className)}>
      {rows.map(({ icon: Icon, label, text, href }) => (
        <li key={label} className="flex items-start gap-2.5 text-[13px] text-foreground">
          <Icon className="mt-0.5 size-4 shrink-0 text-subtle-foreground" strokeWidth={1.8} aria-hidden="true" />
          <span className="sr-only">{label}: </span>
          {href ? <a href={href} {...(href.startsWith("http") ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})} className={cn("min-w-0 break-all font-normal", linkClass)}>{text}</a> : <span className="min-w-0 break-all">{text}</span>}
        </li>
      ))}
    </ul>
  );
}

/** The profile beside the page one is on. Everything else about the person is one step further, on the full page. */
function ProfilePanel({ name, entry, onClose, onLeave, onDialog }: { name: string; entry: CardEntry | null; onClose: () => void; onLeave: () => void; onDialog: (dialog: PersonDialog) => void }) {
  const card = entry && "card" in entry ? entry.card : null;
  const context = usePersonContext(card && !card.isSelf && card.can.open ? card.ref : null);
  const heading = "text-[13px] font-semibold text-foreground";
  return (
    <Drawer open onOpenChange={(open) => (open ? undefined : onClose())} focusPanel className="z-[60]">
      <DrawerHeader><DrawerTitle>Profile</DrawerTitle><DrawerCloseButton /></DrawerHeader>
      <DrawerBody className="space-y-6">
        {!card ? <NoCard name={name} entry={entry} /> : (
          <>
            <div>
              <PersonIdentity card={card} />
              <PersonActionBar card={card} onLeave={onLeave} onDialog={onDialog} className="mt-4" />
            </div>
            {card.headline || card.bio ? <section><h3 className={heading}>About</h3>{card.headline ? <p className="mt-1.5 break-words text-body text-foreground">{card.headline}</p> : null}{card.bio ? <p className="mt-1.5 whitespace-pre-line break-words text-[13px] leading-5 text-muted-foreground">{card.bio}</p> : null}</section> : null}
            {card.email || card.phone || card.location || card.website ? <section><h3 className={heading}>Contact</h3><ReachList card={card} className="mt-2" /></section> : null}
            {card.sharedOrgs.length > 0 && !card.isSelf ? <section><h3 className={heading}>You both belong to</h3><SharedOrgs card={card} className="mt-2" /></section> : null}
            {!card.isSelf ? (
              <section>
                <h3 className={heading}>Between you</h3>
                {!context ? <div role="status" aria-label="Loading" className="mt-2 h-3 w-1/2 animate-pulse rounded bg-surface-strong" /> : context.last || context.next || context.openCommitments > 0 ? <ContextLines context={context} card={card} onLeave={onLeave} className="mt-1" /> : <p className="mt-1.5 text-[13px] text-muted-foreground">No mail, messages or meetings yet.</p>}
              </section>
            ) : null}
            {card.can.open ? <Link href={personHref(card.ref)} onClick={onLeave} className={cn("inline-flex items-center gap-1 text-[13px]", linkClass)}>Open full profile <ArrowUpRight className="size-3.5" aria-hidden="true" /></Link> : null}
          </>
        )}
      </DrawerBody>
    </Drawer>
  );
}
