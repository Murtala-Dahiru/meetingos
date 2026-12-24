"use client";

import * as React from "react";

/** Moving around inside Communicate changes the address without asking the server for a page. */
export function go(href: string, replace = false): void {
  if (`${window.location.pathname}${window.location.search}` === href) return;
  window.history[replace ? "replaceState" : "pushState"](null, "", href);
}

/** A real link: middle click, "open in new tab" and copying the address work. */
export function ChatLink({ href, onClick, ...props }: Omit<React.ComponentPropsWithRef<"a">, "href"> & { href: string }) {
  return (
    <a
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        go(href);
      }}
      {...props}
    />
  );
}
