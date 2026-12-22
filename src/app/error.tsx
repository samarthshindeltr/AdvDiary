"use client";

// Don't echo exception text, which may include client details.
export default function DiaryError({ retry }: { retry: () => void }) {
  return (
    <section role="alert" className="mx-auto max-w-lg p-6">
      <h1 className="text-xl font-bold">This page could not load</h1>
      <p className="my-4">
        Check your saved list or contact your chamber to verify hearings.
        If you were saving a change, check the record before entering it again.
      </p>
      <button type="button" onClick={() => retry()} className="rounded-lg bg-navy-900 px-4 py-3 text-white">
        Try again
      </button>
    </section>
  );
}
