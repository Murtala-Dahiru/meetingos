import type { Metadata } from "next";
import { IntelligenceView } from "@/components/intelligence/intelligence-view";

export const metadata: Metadata = {
  title: "Intelligence",
  description:
    "Ask MeetingOS anything about your work — grounded answers with citations, connected memory, and AI activity history.",
};

export default function MemoryPage() {
  return <IntelligenceView />;
}
