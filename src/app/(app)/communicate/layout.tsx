import type { Metadata } from "next";
import { Suspense } from "react";
import { CommunicateWorkspace } from "@/components/communicate/workspace";

export const metadata: Metadata = { title: "Communicate", description: "Messages, channels and calls." };

/** The workspace stays mounted while the address changes, so conversations open without a page load. */
export default function CommunicateLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Suspense>
        <CommunicateWorkspace />
      </Suspense>
      {children}
    </>
  );
}
