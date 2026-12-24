import type { BookingInsights } from "@/lib/server/booking/host";
import { SectionHeader } from "./section-header";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const share = (part: number, whole: number) => (whole === 0 ? "0%" : `${Math.round((part / whole) * 100)}%`);

export function InsightsSection({ insights }: { insights: BookingInsights }) {
  const { booked, cancelled, noShow, held, leadDays, byType, byWeekday } = insights;
  const finished = held + noShow;
  const busiest = Math.max(...byWeekday, 1);
  const lead = leadDays === null ? "None" : leadDays < 1 ? "Same day" : `${Math.round(leadDays)} ${Math.round(leadDays) === 1 ? "day" : "days"}`;
  return (
    <section aria-labelledby="insights-title">
      <SectionHeader id="insights-title" title="Insights" description={`Bookings made in the last ${insights.days} days. A moved booking counts once.`} />
      {booked === 0 ? (
        <p className="border-y py-6 text-body text-muted-foreground">No bookings in this time yet. Share a booking link to get started.</p>
      ) : (
        <div className="space-y-10">
          <dl className="grid grid-cols-2 gap-y-6 border-y py-5 sm:grid-cols-4">
            {[
              ["Booked", String(booked), null],
              ["Cancelled", String(cancelled), share(cancelled, booked)],
              ["No-shows", String(noShow), finished ? `${share(noShow, finished)} of past bookings` : null],
              ["Booked ahead", lead, "median"],
            ].map(([label, value, note]) => (
              <div key={label}>
                <dt className="text-caption text-muted-foreground">{label}</dt>
                <dd className="mt-1 text-title-2 font-semibold tabular-nums">
                  {value}
                  {note ? <span className="ml-2 text-caption font-normal text-muted-foreground">{note}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
          <div>
            <h4 className="mb-2 text-body font-semibold">By booking link</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-body">
                <thead>
                  <tr className="border-b text-left text-caption text-muted-foreground [&_th]:py-2 [&_th]:font-medium">
                    <th scope="col">Link</th>
                    <th scope="col" className="text-right">Booked</th>
                    <th scope="col" className="text-right">Cancelled</th>
                    <th scope="col" className="text-right">No-shows</th>
                  </tr>
                </thead>
                <tbody className="divide-y border-b">
                  {byType.map((type, index) => (
                    <tr key={index} className="[&_td]:py-2.5">
                      <td className="max-w-60 truncate font-medium">{type.name}</td>
                      <td className="text-right tabular-nums">{type.booked}</td>
                      <td className="text-right tabular-nums">{type.cancelled}</td>
                      <td className="text-right tabular-nums">{type.noShow}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <h4 className="mb-3 text-body font-semibold">By weekday of the meeting</h4>
            <ul className="space-y-1.5">
              {byWeekday.map((count, index) => (
                <li key={index} className="grid grid-cols-[3rem_minmax(0,1fr)_2rem] items-center gap-3 text-body">
                  <span className="text-muted-foreground">{DAYS[index]}</span>
                  <span aria-hidden="true" className="h-2 rounded-full bg-brand-600" style={{ width: `${(count / busiest) * 100}%` }} />
                  <span className="text-right tabular-nums">{count}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
