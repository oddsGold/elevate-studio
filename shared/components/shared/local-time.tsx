"use client";

import { useSyncExternalStore } from "react";

const FORMAT: Intl.DateTimeFormatOptions = {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

const subscribe = () => () => {};

export function LocalTime({ iso }: { iso: string }) {
  const inBrowser = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
  const date = new Date(iso);
  return (
    <time dateTime={iso}>
      {inBrowser
        ? date.toLocaleString("en-US", FORMAT)
        : date.toLocaleString("en-US", { ...FORMAT, timeZone: "UTC", timeZoneName: "short" })}
    </time>
  );
}
