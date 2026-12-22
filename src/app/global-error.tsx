"use client";

export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui", padding: 24 }}>
        <main role="alert" style={{ maxWidth: 480, margin: "auto" }}>
          <h1>Diary unavailable</h1>
          <p>Verify hearings with your saved list or chamber. Recent changes may still be pending.</p>
          <p>Keep this device’s site data intact until you confirm your changes have synced.</p>
          <button type="button" style={{ padding: 12 }} onClick={() => retry()}>Try again</button>
        </main>
      </body>
    </html>
  );
}
