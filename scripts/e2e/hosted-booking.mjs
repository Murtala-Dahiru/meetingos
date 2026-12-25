/**
 * Public booking on a deployed site, as a host and strangers without accounts:
 *
 *   node scripts/e2e/hosted-booking.mjs https://<the site> [folder for pictures]
 *
 * The host makes the link on screen, a guest in another browser books, moves
 * and cancels, and two visitors ask for one time at the same moment. Takes
 * about a minute. The throwaway host is deleted at the end, with everything
 * it owned.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { openBrowser } from "./browser.mjs";

const [origin, folder] = process.argv.slice(2);
if (!/^https:\/\/[^/]+$|^http:\/\/localhost:\d+$/.test(origin ?? "")) throw new Error("Name the address without a path.");
const env = Object.fromEntries(readFileSync(new URL("../../.env", import.meta.url), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^"|"$/g, "")]));
const admin = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });
const tag = randomBytes(3).toString("hex");
const profile = mkdtempSync(path.join(tmpdir(), "hosted-booking-"));
const browser = await openBrowser({ exe: process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe", profile, port: 9600 + Math.floor(Math.random() * 200) });
let failed = 0, hostId;
const must = (what, ok, detail) => {
  if (!ok) throw new Error(`${what}${detail === undefined ? "" : `: ${JSON.stringify(detail).slice(0, 400)}`}`);
};
const step = async (title, work) => {
  const start = Date.now();
  try {
    const note = await work();
    console.log(`ok    ${title} (${((Date.now() - start) / 1000).toFixed(1)} s)${note ? `  ${note}` : ""}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${title}\n      ${String(error?.message ?? error).slice(0, 900)}`);
    throw error;
  }
};
const post = (url, body) => fetch(origin + url, { method: "POST", headers: { "Content-Type": "application/json", origin }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
const api = (who, url) => who.run(`fetch(${JSON.stringify(url)}).then(async(r)=>({status:r.status,body:await r.json().catch(()=>null)}))`);
const slotsOf = async (slug) => (await fetch(`${origin}/api/book/${slug}/slots?type=intro-${tag}`).then((r) => r.json())).days?.flatMap((day) => day.slots) ?? [];
const day = (iso, shift) => new Date(Date.parse(iso) + shift * 86_400_000).toISOString();
const calendarAround = (who, iso) => api(who, `/api/calendar/search?q=${encodeURIComponent(`Intro ${tag}`)}&from=${day(iso, -1)}&to=${day(iso, 1)}`);
const TIMES = "[...document.querySelectorAll('ul[aria-labelledby$=\"-times\"] button')]";
const shot = (who, name) => (folder ? who.shot(path.join(folder, `booking-${name}.png`)) : undefined);

try {
  const host = await browser.person("Host", { origin });
  const guest = await browser.person("Guest", { origin });
  let slug, manageUrl, first, moved;

  await step("the host makes a booking link, and its address is on this site", async () => {
    const email = `mo-booking-${tag}@meetingos-test.invalid`, password = `Tt9${randomBytes(9).toString("hex")}`;
    const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name: `Hana Host ${tag}`, onboarding: { status: "done", step: "preferences" } } });
    if (error) throw error;
    hostId = data.user.id;
    await host.go(`${origin}/sign-in?next=${encodeURIComponent("/calendar/scheduling?tab=links")}`);
    await host.type("input[type=email]", email);
    await host.type("input[type=password]", password);
    await host.key("Enter");
    await host.press("New link");
    await host.type("input[placeholder=Introduction]", `Intro ${tag}`);
    const shown = await host.text();
    must("no address of this site on the form", shown.includes(`${origin}/book/`), /\S+\/book\/\S*/.exec(shown)?.[0]);
    must("a local address on the form", !/localhost|127\.0\.0\.1/.test(shown) || origin.includes("localhost"));
    // The drawer slides in; until then its foot is outside the screen.
    await host.until("the form to stand still", "(()=>{const b=[...document.querySelectorAll(\"button\")].find((e)=>e.textContent.trim()===\"Save link\");const r=b?.getBoundingClientRect();return r&&r.right<=innerWidth&&r.bottom<=innerHeight})()", 20);
    await host.press("Save link");
    await host.says("Booking link saved", 30);
    slug = (await api(host, "/api/calendar/booking-profile")).body?.slug;
    must("the page has no address", slug);
    await shot(host, "host-link");
  });

  await step("a stranger opens it without an account and sees the host and free times", async () => {
    await guest.go(`${origin}/book/${slug}/intro-${tag}`);
    await guest.says(`Hana Host ${tag}`, 40);
    await guest.until("free times", `${TIMES}.length>0`, 40);
    must("asked to sign in", (await guest.run("location.pathname")).startsWith("/book/"));
    await shot(guest, "times");
  });

  await step("the stranger chooses a time, enters name and address, and is booked", async () => {
    await guest.run(`${TIMES}[0].click()`);
    await guest.type("input[autocomplete=name]", "Gina Guest");
    await guest.type("input[autocomplete=email]", `gina-${tag}@meetingos-test.invalid`);
    await guest.press("Confirm booking");
    await guest.says("You're booked with", 40);
    const links = await guest.run("[...document.querySelectorAll('a')].map((a)=>a.href)");
    manageUrl = links.find((href) => href.includes("/book/manage?token="));
    must("no link to change the booking", manageUrl?.startsWith(`${origin}/`), links);
    must("a local address among the links", origin.includes("localhost") || !links.some((href) => /localhost|127\.0\.0\.1/.test(href)));
    await shot(guest, "booked");
    const join = links.find((href) => /\/(meet|meetings\/join)\//.test(href));
    return join ? "with a link to join" : "WITHOUT a link to join: video isn't set up on this server";
  });

  await step("it is in the host's calendar and list of bookings, and is a MeetingOS meeting", async () => {
    const { data, error } = await admin.auth.admin.getUserById(hostId);
    must("the host is gone", !error && data.user);
    const found = await calendarAround(host, new Date().toISOString());
    must("not in the calendar", JSON.stringify(found.body).includes("Gina Guest"), found);
    const event = /"id":"([a-z0-9]{20,})"/.exec(JSON.stringify(found.body))?.[1];
    const detail = await api(host, `/api/calendar/events/${event}`);
    must("the event can't be read", detail.status === 200, detail);
    first = /"startUtc":"([^"]+)"/.exec(JSON.stringify(detail.body))?.[1];
    must("the event has no start", first, detail.body);
    await host.go(`${origin}/meetings`);
    await host.says(`Intro ${tag} with Gina Guest`, 40);
    await host.go(`${origin}/calendar/scheduling?tab=bookings`);
    await host.says("Gina Guest", 40);
    await shot(host, "bookings");
  });

  await step("the booked time is no longer offered; of two visitors asking for one time only one gets it", async () => {
    const free = await slotsOf(slug);
    must("no times left", free.length > 3, free.length);
    must("the taken time is still offered", !free.some((slot) => Date.parse(slot.startUtc) === Date.parse(first)));
    const slot = free[3];
    const ask = (n) => ({ meetingTypeSlug: `intro-${tag}`, slotStartUtc: slot.startUtc, slotEndUtc: slot.endUtc, guestName: `Racer ${n}`, guestEmail: `racer${n}-${tag}@meetingos-test.invalid`, guestTimeZone: "Asia/Tokyo", idempotencyKey: `${tag}-${n}-${"0".repeat(16)}` });
    const answers = await Promise.all([post(`/api/book/${slug}`, ask(1)), post(`/api/book/${slug}`, ask(2))]);
    must("not exactly one", answers.map((a) => a.status).sort().join() === "200,409", answers);
    const winner = answers.findIndex((a) => a.status === 200) + 1;
    const again = await post(`/api/book/${slug}`, ask(winner));
    must("sending twice made a second booking", again.status === 200 && again.body.manageToken === answers[winner - 1].body.manageToken, again);
  });

  await step("the guest moves the booking, and the calendar follows", async () => {
    await guest.go(manageUrl);
    await guest.press("Reschedule");
    await guest.until("free times", `${TIMES}.length>0`, 40);
    await guest.run(`${TIMES}.at(-1).click()`);
    await guest.press("Move booking");
    await guest.until("the question to close", "!document.querySelector('[role=alertdialog],[role=dialog]')", 40);
    const found = await calendarAround(host, first);
    const event = /"id":"([a-z0-9]{20,})"[^{}]*Gina Guest/.exec(JSON.stringify(found.body))?.[1] ?? /"id":"([a-z0-9]{20,})"/.exec(JSON.stringify(found.body))?.[1];
    moved = /"startUtc":"([^"]+)"/.exec(JSON.stringify((await api(host, `/api/calendar/events/${event}`)).body))?.[1];
    must("the calendar still has the old time", moved && moved !== first, { first, moved });
    must("the old time isn't free again", (await slotsOf(slug)).some((slot) => Date.parse(slot.startUtc) === Date.parse(first)));
  });

  await step("the guest cancels, and the time is free again", async () => {
    await guest.go(manageUrl);
    await guest.press("Cancel booking");
    await guest.until("the question", "!!document.querySelector('[role=alertdialog],[role=dialog]')", 20);
    await guest.run("[...document.querySelectorAll('[role=alertdialog] button,[role=dialog] button')].find((b)=>/^Cancel booking/.test(b.textContent.trim())).click()");
    await guest.until("the booking to be cancelled", "/cancel+ed/i.test(document.querySelector('h1')?.textContent??'')||/was cancelled|is cancelled/i.test(document.body.innerText)", 40);
    must("the time isn't free again", (await slotsOf(slug)).some((slot) => Date.parse(slot.startUtc) === Date.parse(moved)));
    await shot(guest, "cancelled");
  });

  await step("a wrong link to a booking opens nothing", async () => {
    const answer = await post("/api/book/manage", { action: "cancel", token: "x".repeat(43) });
    must("it was accepted", answer.status !== 200, answer);
  });
  for (const who of [host, guest]) if (who.errors.length) { failed++; console.log(`FAIL  ${who.name}'s browser reported errors\n      ${[...new Set(who.errors)].join("\n      ").slice(0, 900)}`); }
} catch {
  // Said above; the later steps need the earlier ones.
} finally {
  await browser.close();
  if (hostId) {
    const { error } = await admin.auth.admin.deleteUser(hostId);
    if (error) console.log(`An account is left: mo-booking-${tag}`);
  }
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
