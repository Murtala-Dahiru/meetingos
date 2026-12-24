"use client";

import * as React from "react";
import { PersonTrigger } from "@/components/people/person-popover";

/** A person's name or picture on Home: opens the same card as everywhere else. */
export function Person({ person, name, className, children }: { person: string | null; name: string; className?: string; children: React.ReactNode }) {
  if (!person) return <span className={className}>{children}</span>;
  return (
    <PersonTrigger person={person} name={name} className={className}>
      {children}
    </PersonTrigger>
  );
}
