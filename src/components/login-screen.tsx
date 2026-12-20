"use client";
import { Calendar, IndianRupee, ShieldCheck } from "lucide-react";
import { AppLogo } from "@/components/app-logo";
import { useAuth } from "@/lib/auth";

export function LoginScreen() {
  const { signInWithGoogle, loading, authError } = useAuth();

  return (
    <div className="login-enter relative min-h-screen overflow-hidden bg-gradient-to-br from-[#071D42] via-[#0B2A5B] to-[#0D1A33] flex flex-col items-center justify-center px-6 py-10">
      {/* Ambient background glow */}
      <div className="pointer-events-none absolute -top-28 -left-24 size-80 rounded-full bg-navy-600/25 blur-3xl float-slow" />
      <div className="pointer-events-none absolute -bottom-28 -right-24 size-80 rounded-full bg-amber-500/15 blur-3xl float-slow" />

      {/* Brand */}
      <div className="login-brand relative z-10 mb-8 flex flex-col items-center text-center">
        <div className="mb-4 flex size-20 items-center justify-center overflow-hidden rounded-3xl border border-white/25 bg-white p-1 shadow-2xl">
          <AppLogo className="size-full rounded-2xl" />
        </div>
        <h1 className="text-3xl font-bold tracking-tight text-white">AdvDiary 2.0</h1>
        <p className="mt-1.5 text-sm font-medium text-white/65">
          Digital Case Diary &amp; Practice Workspace
        </p>
      </div>

      {/* Card */}
      <div className="login-panel relative z-10 w-full max-w-sm rounded-3xl border border-white/15 bg-white/10 p-8 shadow-2xl backdrop-blur-xl">
        <h2 className="mb-1 text-center text-xl font-bold text-white">Welcome Back</h2>
        <p className="mb-6 text-center text-sm text-white/60">
          Sign in to access your cases, hearings &amp; client fees
        </p>

        <div className="mb-6 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl border border-white/10 bg-white/5 px-2 py-2.5">
            <Calendar className="mx-auto mb-1 size-4 text-amber-300" />
            <span className="block text-[11px] font-medium text-white/80">Hearings</span>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/5 px-2 py-2.5">
            <IndianRupee className="mx-auto mb-1 size-4 text-emerald-300" />
            <span className="block text-[11px] font-medium text-white/80">Client Fees</span>
          </div>
          <div className="rounded-xl border border-white/10 bg-white/5 px-2 py-2.5">
            <ShieldCheck className="mx-auto mb-1 size-4 text-sky-300" />
            <span className="block text-[11px] font-medium text-white/80">Cloud Sync</span>
          </div>
        </div>

        {/* Error message */}
        {authError && (
          <div className="mb-4 rounded-xl border border-red-400/40 bg-red-500/20 px-4 py-3 text-center text-sm text-red-200">
            {authError}
          </div>
        )}

        {/* Google Sign-In Button */}
        <button
          id="google-signin-btn"
          onClick={signInWithGoogle}
          disabled={loading}
          className="flex w-full items-center justify-center gap-3 rounded-2xl bg-white px-5 py-3.5 text-[15px] font-semibold text-slate-800 shadow-lg transition-all duration-150 hover:bg-slate-100 hover:shadow-xl active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? (
            <div className="size-5 rounded-full border-2 border-slate-300 border-t-slate-700 animate-spin" />
          ) : (
            <svg width="20" height="20" viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              <path fill="none" d="M0 0h48v48H0z" />
            </svg>
          )}
          {loading ? "Signing in…" : "Continue with Google"}
        </button>

        <p className="mt-6 text-center text-xs leading-relaxed text-white/40">
          By continuing, you agree to our terms of service and privacy policy.
        </p>
      </div>

      <p className="relative z-10 mt-8 text-xs text-white/30">AdvDiary 2.0 · For Indian Advocates</p>
    </div>
  );
}
