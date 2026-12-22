/// <reference lib="webworker" />
import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { NetworkFirst, ExpirationPlugin, Serwist } from "serwist";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const APP_SHELL_CACHE = "advdiary-app-shell-v2";
const APP_SHELL_ROUTES = [
  "/",
  "/today",
  "/tomorrow",
  "/cases",
  "/case",
  "/calendar",
  "/fees",
  "/new-case",
  "/profile",
  "/offline",
];

// Static export uses one public Flight payload per page for client navigation.
// The HTML shell alone would force Next to restart the diary on every tab change.
const ROUTE_FILES = APP_SHELL_ROUTES.map(route => route === "/" ? "/index.txt" : route + ".txt");
const ROUTE_CACHE = "advdiary-static-routes-v1";

async function warmRouteCache() {
  const cache = await caches.open(ROUTE_CACHE);
  await Promise.allSettled(ROUTE_FILES.map(async path => {
    const response = await fetch(path, { cache: "reload", credentials: "omit" });
    if (response.ok && !response.redirected &&
        /^text\/(plain|x-component)\b/i.test(response.headers.get("content-type") ?? "")) {
      await cache.put(path, response);
    }
  }));
}

function normalizePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname.endsWith("/") ? pathname.slice(0, -1) : pathname;
}

async function toCleanHtmlResponse(res: Response): Promise<Response> {
  const body = await res.arrayBuffer();
  const headers = new Headers();
  headers.set("content-type", res.headers.get("content-type") || "text/html; charset=utf-8");
  headers.set("cache-control", "no-cache");
  return new Response(body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function warmAppShellCache(): Promise<void> {
  await caches.delete("advdiary-app-shell-v1");
  const cache = await caches.open(APP_SHELL_CACHE);
  await Promise.allSettled(
    APP_SHELL_ROUTES.map(async (route) => {
      try {
        const req = new Request(route, { credentials: "same-origin" });
        const res = await fetch(req);
        if (res.ok && !res.redirected) {
          const cleanRes = await toCleanHtmlResponse(res);
          await cache.put(new Request(normalizePath(route)), cleanRes);
        }
      } catch {
        // Ignore individual failures when warming offline cache
      }
    })
  );
}

async function matchAppShellRoute(pathname: string): Promise<Response | undefined> {
  const cache = await caches.open(APP_SHELL_CACHE);
  const clean = normalizePath(pathname);
  const candidates = [clean, `${clean}.html`, `${clean}/`, pathname];
  for (const key of candidates) {
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
  }
  const fallbackOffline =
    (await cache.match("/offline", { ignoreSearch: true })) ??
    (await cache.match("/offline.html", { ignoreSearch: true })) ??
    (await cache.match("/", { ignoreSearch: true }));
  return fallbackOffline ?? undefined;
}

const serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: false,
  runtimeCaching: [
    // Offline-first App Shell Navigation (ignoreSearch matches /case/?id=... to cached /case).
    {
      matcher: ({ request, url, sameOrigin }) =>
        sameOrigin &&
        request.mode === "navigate" &&
        !url.pathname.startsWith("/api/") &&
        !url.pathname.startsWith("/__/auth"),
      handler: async ({ request, url }) => {
        const cleanKey = normalizePath(url.pathname);
        if (!self.navigator.onLine && APP_SHELL_ROUTES.includes(cleanKey)) {
          const saved = await matchAppShellRoute(cleanKey);
          if (saved) return saved;
        }
        const cache = await caches.open(APP_SHELL_CACHE);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        try {
          const networkRes = await fetch(request, { signal: controller.signal });
          clearTimeout(timer);
          if (networkRes && networkRes.ok && !networkRes.redirected) {
            const cleanRes = await toCleanHtmlResponse(networkRes.clone());
            await cache.put(new Request(cleanKey), cleanRes);
          }
          return networkRes;
        } catch {
          clearTimeout(timer);
          const cached = await matchAppShellRoute(url.pathname);
          if (cached) return cached;
          return new Response(
            "<!doctype html><html><body style='font-family:sans-serif;padding:24px'><h1>You are offline</h1><p>Reconnect to load this AdvDiary page.</p></body></html>",
            { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } }
          );
        }
      },
    },
    {
      matcher: ({ url, sameOrigin }) => sameOrigin && ROUTE_FILES.includes(url.pathname),
      handler: async ({ request, url }) => {
        const cache = await caches.open(ROUTE_CACHE);
        if (!self.navigator.onLine) {
          const saved = await cache.match(url.pathname);
          if (saved) return saved;
        }
        try {
          return await fetch(request);
        } catch (error) {
          const saved = await cache.match(url.pathname);
          if (saved) return saved;
          throw error;
        }
      },
    },
    // Cache RSC payloads ignoring volatile ?_rsc search param so client-side navigation works offline.
    {
      matcher: ({ request, url, sameOrigin }) =>
        sameOrigin &&
        request.headers.get("RSC") === "1" &&
        !url.pathname.startsWith("/api/") &&
        !url.pathname.startsWith("/__/auth"),
      handler: new NetworkFirst({
        cacheName: "advdiary-rsc-pages-v1",
        networkTimeoutSeconds: 2,
        matchOptions: { ignoreSearch: true },
        plugins: [
          new ExpirationPlugin({
            maxEntries: 64,
            maxAgeSeconds: 7 * 24 * 60 * 60,
          }),
        ],
      }),
    },
    ...defaultCache,
  ],
});

serwist.addEventListeners();

self.addEventListener("activate", (event) => {
  // Never reuse static route files from an older bundle.
  event.waitUntil(Promise.all([
    warmAppShellCache(),
    caches.delete(ROUTE_CACHE).then(warmRouteCache),
  ]));
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "WARM_APP_SHELL") {
    event.waitUntil(warmAppShellCache());
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl =
    (event.notification.data && typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/today") || "/today";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          void client.focus();
          if ("navigate" in client && typeof client.navigate === "function") {
            return client.navigate(targetUrl);
          }
          return client;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
