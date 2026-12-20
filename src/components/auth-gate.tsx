"use client";
import { useAuth } from "@/lib/auth";
import { LoginScreen } from "@/components/login-screen";
import { AppLogo } from "@/components/app-logo";
import type { ReactNode } from "react";

export function AuthGate({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen bg-[#0B2A5B] flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="w-16 h-16 bg-white rounded-3xl flex items-center justify-center border border-white/25 p-1 shadow-xl overflow-hidden">
            <AppLogo className="size-full rounded-2xl" />
          </div>
          <div className="w-6 h-6 border-2 border-white/30 border-t-white rounded-full animate-spin" />
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  return <>{children}</>;
}
