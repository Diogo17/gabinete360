"use client";

import React, { useEffect, useState } from "react";

interface PlenaryCountdownProps {
  durationSeconds: number;
  elapsedSeconds: number;
  isRunning: boolean;
  startedAt?: string | null;
  serverClockOffsetMs?: number;
  className?: string;
  size?: "sm" | "lg" | "hero";
}

export function computeRemainingSeconds(params: {
  durationSeconds: number;
  elapsedSeconds: number;
  isRunning: boolean;
  startedAt?: string | null;
  nowMs?: number;
}) {
  const { durationSeconds, elapsedSeconds, isRunning, startedAt, nowMs = Date.now() } = params;
  let totalElapsed = elapsedSeconds || 0;
  if (isRunning && startedAt) {
    const startMs = new Date(startedAt).getTime();
    if (!Number.isNaN(startMs)) {
      totalElapsed += Math.max(0, Math.floor((nowMs - startMs) / 1000));
    }
  }
  return durationSeconds - totalElapsed;
}

export function formatSecondsClock(secondsInput: number) {
  const negative = secondsInput < 0;
  const abs = Math.abs(Math.trunc(secondsInput));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  return `${negative ? "-" : ""}${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function PlenaryCountdown({
  durationSeconds,
  elapsedSeconds,
  isRunning,
  startedAt,
  serverClockOffsetMs = 0,
  className = "",
  size = "lg",
}: PlenaryCountdownProps) {
  const [remaining, setRemaining] = useState(() =>
    computeRemainingSeconds({
      durationSeconds,
      elapsedSeconds,
      isRunning,
      startedAt,
      nowMs: Date.now() + serverClockOffsetMs,
    })
  );

  useEffect(() => {
    const refresh = () => {
      setRemaining(
        computeRemainingSeconds({
          durationSeconds,
          elapsedSeconds,
          isRunning,
          startedAt,
          nowMs: Date.now() + serverClockOffsetMs,
        })
      );
    };
    refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    if (!isRunning) {
      return () => document.removeEventListener("visibilitychange", onVisibility);
    }
    const timer = setInterval(refresh, 500);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [durationSeconds, elapsedSeconds, isRunning, startedAt, serverClockOffsetMs]);

  const toneClass =
    remaining <= 0
      ? "text-[#F87171] animate-pulse"
      : remaining <= 60
        ? "text-[#FBBF24]"
        : "text-[#34D399]";

  const sizeClass =
    size === "hero"
      ? "text-6xl sm:text-8xl font-mono font-bold tracking-tight"
      : size === "lg"
        ? "text-3xl sm:text-4xl font-mono font-bold tracking-tight"
        : "text-base font-mono font-semibold";

  return <span className={`${sizeClass} ${toneClass} ${className}`}>{formatSecondsClock(remaining)}</span>;
}
