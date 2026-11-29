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
  const now = new Date();
  const otherYear = inBrowser
    ? date.getFullYear() !== now.getFullYear()
    : date.getUTCFullYear() !== now.getUTCFullYear();
  const format: Intl.DateTimeFormatOptions = otherYear ? { ...FORMAT, year: "numeric" } : FORMAT;
  return (
    <time dateTime={iso}>
      {inBrowser
        ? date.toLocaleString("en-US", format)
        : date.toLocaleString("en-US", { ...format, timeZone: "UTC", timeZoneName: "short" })}
    </time>
  );
}
