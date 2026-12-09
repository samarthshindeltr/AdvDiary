"use client";

import Link from "next/link";
import { WifiOff, RefreshCw, Home, Folder } from "lucide-react";

export default function OfflinePage() {
  return (
    <div className="page-enter px-4 py-12 lg:py-16">
      <div className="surface-card mx-auto max-w-md p-6 text-center space-y-4">
        <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600 dark:text-amber-400">
          <WifiOff className="size-7" />
        </div>
        <div>
          <h1 className="text-xl font-bold text-foreground">You are offline</h1>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            This page is not cached for offline viewing yet, or your internet connection is disconnected. Cached cases, hearings, and fees remain available offline.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-navy-900 dark:bg-navy-600 px-4 text-xs font-semibold text-white hover:bg-navy-800 dark:hover:bg-navy-700 transition-colors"
          >
            <RefreshCw className="size-3.5" />
            Try Again
          </button>
          <Link
            href="/cases"
            className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-xl border border-border bg-background px-4 text-xs font-semibold text-foreground hover:bg-muted transition-colors"
          >
            <Folder className="size-3.5" />
            Cached Cases
          </Link>
        </div>

        <div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-navy-700 dark:text-sky-400 hover:underline"
          >
            <Home className="size-3.5" />
            Return to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
