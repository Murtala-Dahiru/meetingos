import type { Metadata } from "next";
import { CalendarView } from "@/components/calendar/calendar-view";

export const metadata: Metadata = {
  title: "Calendar",
  description: "Scheduling that understands your time, energy, and relationships.",
};

export default function CalendarPage() {
  return <CalendarView />;
}
