"use client";

import Link from "next/link";
import { Video } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { useRunningMeeting } from "@/lib/meetings/running";
import { cn } from "@/lib/utils";

/** Into the meeting's room, or back to it for whoever is already inside. */
export function RoomLink({ meetingId, live }: { meetingId: string; live: boolean }) {
  const inside = useRunningMeeting()?.meetingId === meetingId;
  return (
    <Link href={`/meetings/join/${meetingId}`} className={cn(buttonVariants({ variant: live && !inside ? "live" : "primary", size: "lg" }), "shrink-0 self-start")}>
      <Video aria-hidden="true" /> {inside ? "Return" : live ? "Join now" : "Open the room"}
    </Link>
  );
}
