"use client";

import { createPortal } from "react-dom";
import { useSyncExternalStore } from "react";
import { env } from "@/lib/env";
import { useLiveScoring } from "@/lib/queries";
import { REPO_URL } from "./repo-link";

export const STATUS_SLOT = "status-slot";
const subscribe = () => () => {};

// pages add readouts to the bar through this
export function StatusItems({ children }: { children: React.ReactNode }) {
  const target = useSyncExternalStore(
    subscribe,
    () => document.getElementById(STATUS_SLOT),
    () => null,
  );
  return target ? createPortal(children, target) : null;
}

export function StatusBar() {
  return (
    <footer className="flex h-[26px] shrink-0 items-center gap-4 border-t border-line bg-panel px-3.5 text-xs text-text-2">
      <div id={STATUS_SLOT} className="flex min-w-0 items-center empty:hidden gap-4 overflow-hidden whitespace-nowrap" />
      <span className="ml-auto whitespace-nowrap max-md:hidden">Model {env.modelVersion}</span>
      {env.commit && (
        <a href={`${REPO_URL}/commit/${env.commit}`} target="_blank" rel="noreferrer" className="font-mono whitespace-nowrap hover:text-text max-md:hidden">
          {env.commit.slice(0, 7)}
        </a>
      )}
      <LiveScoring />
    </footer>
  );
}

function LiveScoring() {
  const live = useLiveScoring();
  if (live === undefined) return <span className="whitespace-nowrap">Checking live scoring…</span>;
  return <span className={live ? "whitespace-nowrap text-help" : "whitespace-nowrap text-warn"}>{live ? "Live scoring on" : "Live scoring down"}</span>;
}

// says what still works while the scoring server is asleep or down
export function LiveScoringNotice() {
  if (useLiveScoring() !== false) return null;
  return (
    <p role="status" className="shrink-0 border-b border-line bg-raised px-3.5 py-1.5 text-xs text-text-2">
      <b className="font-semibold text-warn">Live scoring is down.</b> The example sites, the pins on the globe and the best sites all work. Clicking
      anywhere else won&apos;t get a score until the server is back{env.liveScoring ? ", which takes about a minute if it was asleep" : ""}.
    </p>
  );
}
