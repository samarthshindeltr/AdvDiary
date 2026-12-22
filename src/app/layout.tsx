import type { Metadata, Viewport } from "next";
import { Inter, Noto_Sans_Devanagari } from "next/font/google";
import "./globals.css";
import { CaseNavigation } from "@/components/case-navigation";
import { DataProvider } from "@/lib/store";
import { AuthProvider } from "@/lib/auth";
import { BottomNav } from "@/components/bottom-nav";
import { Toaster } from "@/components/ui/toast";
import { AuthGate } from "@/components/auth-gate";
import { ThemeWatcher } from "@/components/theme-watcher";
import { SmartNotificationProvider } from "@/components/smart-notification-context";
import { SyncStatusBanner } from "@/components/sync-status-banner";
import { UnsavedNavigationProvider } from "@/components/unsaved-navigation";

const inter = Inter({ variable: "--font-sans", subsets: ["latin"] });
const notoSansDevanagari = Noto_Sans_Devanagari({
  variable: "--font-devanagari",
  weight: ["400", "500", "600", "700"],
  subsets: ["devanagari"],
});

export const metadata: Metadata = {
  title: "AdvDiary 2.0",
  description: "Legal Case Management PWA for Indian Advocates",
  icons: {
    icon: [
      { url: "/favicon.ico" },
      { url: "/icons/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-16x16.png", sizes: "16x16", type: "image/png" },
      { url: "/icons/advdiary-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    shortcut: ["/favicon.ico"],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0B2A5B",
};

const themeInitScript = `
(function() {
  try {
    var dark = localStorage.getItem('advdiary-theme') === 'dark';
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <link rel="manifest" href="/manifest.json" />
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className={`${inter.variable} ${notoSansDevanagari.variable} font-sans min-h-dvh bg-background text-foreground antialiased`}>
        <ThemeWatcher />
        <AuthProvider>
          <AuthGate>
            <Toaster>
              <DataProvider>
                <SmartNotificationProvider>
                  <UnsavedNavigationProvider>
                    <div className="min-h-dvh overflow-x-clip bg-background text-foreground lg:flex">
                      <BottomNav />
                      <main className="w-full min-w-0 flex-1 app-main lg:ml-64 lg:px-8 lg:py-8 lg:pb-8">
                        <div className="mx-auto w-full max-w-[1280px]">
                          <SyncStatusBanner />
                          <CaseNavigation>{children}</CaseNavigation>
                        </div>
                      </main>
                    </div>
                  </UnsavedNavigationProvider>
                </SmartNotificationProvider>
              </DataProvider>
            </Toaster>
          </AuthGate>
        </AuthProvider>
      </body>
    </html>
  );
}
