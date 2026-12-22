"use client";

import { useCallback, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import CaseDetailPage from "@/app/case/page";

export function useOpenCase() {
  const router = useRouter();
  return useCallback((id: string) => {
    const href = `/case?id=${encodeURIComponent(id)}`;
    if (navigator.onLine) {
      router.push(href);
      return;
    }
    // Keep the hydrated diary mounted even if the route payload was never cached.
    window.history.pushState(null, "", href);
    window.scrollTo(0, 0);
  }, [router]);
}

export function CaseNavigation({ children }: { children: ReactNode }) {
  const path = usePathname();
  return path === "/case" || path === "/case/" ? <CaseDetailPage /> : children;
}
