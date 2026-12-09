# AdvDiary 2.0 — Complete Project Analysis Report

> **Purpose**: Self-contained technical reference for an AI or engineer with no direct access to the source repository. Every file path, symbol name, line range, schema field, and behavior reported below was verified directly from the repository files and git history. Unverified or externally configured items are marked **UNCONFIRMED**. Secret values are replaced with `[REDACTED]`.

---

## 1. Overview

### What the Project Does
**AdvDiary 2.0** is a client-side Progressive Web Application (PWA) for legal case and court hearing diary management, tailored for Indian advocates. Signed-in advocates manage their cases (client details, case numbers, court names, CNR numbers, opposite party, case type, stage, notes, and next hearing dates) and per-case hearing histories, view a daily prioritized agenda (**Overdue**, **Today**, **Upcoming next 7 days**), browse a monthly hearing calendar, and contact clients directly via phone call or WhatsApp.

### Who It Is For
- Solo Indian advocates and legal practitioners (`AdvDiary 2.0 · For Indian Advocates` in `src/components/login-screen.tsx:56` and `public/manifest.json:4`).
- Although legacy type fields (`members`, `memberIds`) and empty directories (`src/app/api/team/*`, `src/app/team/accept`) remain from an earlier multi-member design, the current codebase is strictly **single-user, owner-scoped**.

### Main Features
1. **Google Authentication**: Desktop popup (`signInWithPopup`) and mobile/iPadOS redirect (`signInWithRedirect`) via Firebase Auth, with first-party `/__/auth/*` proxy rewrites on Vercel.
2. **Today Agenda Dashboard (`/`)**: Time-of-day greeting, summary counter card (`Today's hearings` = today + overdue count), categorized hearing cards (**Overdue**, **Today**, **Upcoming (next 7 days)**), and one-tap Call / WhatsApp / Open actions.
3. **Cases Directory (`/cases`)**: Live search across client name, case number, court, opposite party, CNR number, and normalized phone digits; status filter tabs (`All`, `Active`, `Closed`); custom sorting prioritizing upcoming hearings chronologically, then past hearings reverse-chronologically, then undated cases by `createdAt`.
4. **Case Detail & Hearing Management (`/case?id=<caseId>`)**: Static-export-compatible query-routed detail page with `Hearings`, `Notes`, and `Info` tabs; create/edit/delete/mark-done hearings; automatic `nextHearingDate` recalculation; inline case notes editor; edit case sheet; close/reopen case status; soft-delete case (`deletedAt`).
5. **Monthly Calendar (`/calendar`)**: Month grid with hearing count dots (red indicator for past uncompleted hearings/overdue `nextHearingDate`), date selection, and clickable case list for the selected date.
6. **Profile & Settings (`/profile`)**: Firestore-synced display name editing, device-local IndexedDB profile photo upload/preview/removal (with `BroadcastChannel` cross-tab sync), case/hearing statistics, Light/Dark theme toggle (`localStorage`), and Sign Out.
7. **PWA Support**: Web app manifest (`public/manifest.json`) and Serwist service worker (`src/sw.ts` compiled to `public/sw.js`).

### Current Status
- **Active static web app** configured for Next.js static export (`output: "export"` to `out/`) deployed on Vercel (with `firebase.json` also configured for Firebase Hosting and Firestore rules/indexes).
- **Uncommitted local changes** exist in the working tree on branch `main` (`README.md`, `src/lib/auth.tsx`, `src/lib/firebase.ts`).
- **Removed features**: Multi-user team sharing (`src/app/team/page.tsx`, `firebase-admin`, dynamic `/cases/[id]`), and the Android Trusted Web Activity wrapper (`android-twa/`) were removed in prior commits (`9f2415e` and `cafb538`), though `README.md` still documents the removed `android-twa` workflow and empty directory remnants remain in `src/app/`.
- **Test coverage**: Zero automated unit, integration, or E2E tests exist in the repository.

---

## 2. Tech Stack

Exact resolved versions below were verified from `package.json` and `node_modules/<package>/package.json`.

### Runtime Dependencies
| Package | `package.json` Range | Installed Version | Purpose in Project |
| :--- | :--- | :--- | :--- |
| `next` | `16.4.3` | `16.4.3` | React framework configured for static export (`output: "export"`). |
| `react` | `19.2.8` | `19.2.8` | UI component library (client-rendered App Router pages). |
| `react-dom` | `19.2.8` | `19.2.8` | DOM renderer for React 19. |
| `firebase` | `^12.19.0` | `12.19.0` | Firebase Web SDK: Authentication (`firebase/auth`) and Cloud Firestore (`firebase/firestore`). |
| `@serwist/next` | `^9.5.12` | `9.5.13` | Next.js webpack integration generating `public/sw.js` from `src/sw.ts`. |
| `serwist` | `^9.5.12` | `9.5.13` | Service worker runtime (`Serwist` class in `src/sw.ts`). |
| `@base-ui/react` | `^1.8.0` | `1.8.0` | Headless accessible UI primitives used in `src/components/ui/` (`Button`, `Dialog`, `Input`, `Select`, `Sheet`, `Tabs`, `Toast`). |
| `lucide-react` | `^1.48.0` | `1.48.0` | SVG icon library used across navigation, cards, headers, dialogs, and profile. |
| `date-fns` | `^4.4.0` | `4.4.0` | Date parsing, formatting, and comparison (`format`, `parseISO`, `isToday`, `isBefore`, `startOfDay`, `addDays`, `startOfMonth`, `endOfMonth`, `eachDayOfInterval`, `getDay`, `addMonths`, `subMonths`, `isSameDay`). |
| `class-variance-authority` | `^0.7.1` | `0.7.1` | Variant styling helper (`cva`) used in `src/components/ui/button.tsx` and unused `src/components/ui/tabs.tsx`. |
| `cn` | `^0.4.0` | `0.4.0` | Classname merging utility imported directly by `src/components/ui/*.tsx` and re-exported by unused `src/lib/utils.ts`. |
| `shadcn` | `^4.22.1` | `4.22.1` | shadcn CLI / Tailwind CSS helper (`@import "shadcn/tailwind.css"` in `src/app/globals.css:3`). |
| `tw-animate-css` | `^1.4.0` | `1.4.0` | Tailwind CSS animation utilities (`@import "tw-animate-css"` in `src/app/globals.css:2`). |
| `react-hook-form` | `^7.89.0` | `7.89.0` | **Unused** in `src/`; installed as dependency but all forms use React `useState`. |
| `@hookform/resolvers` | `^5.9.1` | `5.9.1` | **Unused** in `src/`. |
| `zod` | `^3.25.76` | `3.25.76` | **Unused** in `src/`. |

### Development Dependencies & Overrides
| Package | `package.json` Range | Installed Version | Purpose in Project |
| :--- | :--- | :--- | :--- |
| `typescript` | `^5` | `5.9.3` | Static type checking (`strict: true` in `tsconfig.json:7`). |
| `tailwindcss` | `^4` | `4.3.3` | Utility-first CSS v4 with `@theme inline` tokens in `src/app/globals.css`. |
| `@tailwindcss/postcss` | `^4` | `UNCONFIRMED` (not directly queried) | PostCSS plugin for Tailwind v4 in `postcss.config.mjs:3`. |
| `eslint` | `^9` | `9.39.5` | Linting runner. |
| `eslint-config-next` | `16.4.3` | `16.4.3` | Next.js Core Web Vitals + TypeScript flat ESLint rules in `eslint.config.mjs`. |
| `serve` | `^14.2.6` | `14.2.6` | Static file server used by `npm run start` (`serve --listen tcp://127.0.0.1:3000 out`). |
| `@types/node` | `^20` | `UNCONFIRMED` (not directly queried) | Node.js TypeScript definitions. |
| `@types/react` | `^19` | `UNCONFIRMED` (not directly queried) | React TypeScript definitions. |
| `@types/react-dom` | `^19` | `UNCONFIRMED` (not directly queried) | React DOM TypeScript definitions. |
| `@grpc/grpc-js` (override) | `1.14.6` | `UNCONFIRMED` (transitive) | Dependency version override in `package.json:41`. |
| `compression` (override) | `1.8.2` | `UNCONFIRMED` (transitive) | Dependency version override in `package.json:42`. |

### Platform & Browser Technologies
- **Cloud Backend**: Google Firebase (Authentication + Cloud Firestore).
- **Client Storage**: Browser IndexedDB (`advdiary-local-profile`), `localStorage` (`advdiary-theme`), `BroadcastChannel` (`advdiary-local-profile-photo`).
- **Fonts**: `Inter` and `Noto_Sans_Devanagari` loaded via `next/font/google` in `src/app/layout.tsx:2,10-11`.
- **Hosting / CDN**: Vercel (primary, via `vercel.json`) and Firebase Hosting (configured in `firebase.json`).

---

## 3. Folder Structure

Excludes `node_modules`, `.next`, `.git`, `.vercel`, `out`, `build`, `dist`, and `.turbo`.

```text
d:\adv d\adv 2.o/
├── .env.example                          # Template documenting required NEXT_PUBLIC_FIREBASE_* env vars
├── .env.local                            # Local environment variables (Firebase config + VERCEL_OIDC_TOKEN) [gitignored]
├── .env.vercel                           # Pulled Vercel environment variables (NEXT_PUBLIC_FIREBASE_*) [gitignored]
├── .firebaserc                           # Default Firebase project alias ("adv-diary-100ff")
├── .gitignore                            # Git ignore rules (node_modules, .next, out, public/sw.js, .env*, android-twa outputs, build logs, IDE folders)
├── .vscode/
│   └── settings.json                     # VS Code Live Server port setting (5502)
├── AGENTS.md                             # Next.js 16 breaking-changes notice for AI coding agents
├── CLAUDE.md                             # References @AGENTS.md
├── README.md                             # Setup, Vercel deployment, mobile auth proxy, security, and outdated Android APK instructions
├── components.json                       # shadcn/ui configuration (base-nova style, Tailwind v4, Lucide icons)
├── eslint.config.mjs                     # ESLint 9 flat config extending eslint-config-next/core-web-vitals and typescript
├── firebase.json                         # Firebase Firestore rules/indexes paths, Hosting ("out"), security headers, and Emulator ports
├── firestore.indexes.json                # Legacy composite Firestore index definitions (unused by current queries)
├── firestore.rules                       # Firestore security rules enforcing owner-only access and field validation
├── next-env.d.ts                         # Auto-generated Next.js TypeScript reference file
├── next.config.ts                        # Next.js config: static export (output: "export"), trailingSlash: false, Serwist SW wrapper
├── package-lock.json                     # npm dependency lockfile
├── package.json                          # Scripts (dev, build --webpack, start, lint), dependencies, and overrides
├── postcss.config.mjs                    # PostCSS config enabling @tailwindcss/postcss
├── preview.html                          # Standalone Phase 0 HTML/CSS/JS interactive UI design mockup
├── public/
│   ├── file.svg                          # Default create-next-app SVG asset (unused)
│   ├── globe.svg                         # Default create-next-app SVG asset (unused)
│   ├── icons/
│   │   ├── advdiary-192.png              # 192x192 PWA app icon
│   │   └── advdiary-512.png              # 512x512 PWA maskable/any app icon
│   ├── manifest.json                     # PWA Web App Manifest
│   ├── next.svg                          # Default create-next-app SVG asset (unused)
│   ├── sw.js                             # Generated compiled Serwist service worker (gitignored build artifact)
│   ├── vercel.svg                        # Default create-next-app SVG asset (unused)
│   └── window.svg                        # Default create-next-app SVG asset (unused)
├── src/
│   ├── sw.ts                             # Serwist service worker source (precache + defaultCache runtime caching)
│   ├── app/
│   │   ├── api/                          # Empty directory tree left over from removed team API routes
│   │   │   └── team/
│   │   │       ├── invites/
│   │   │       │   └── accept/           # Empty directory
│   │   │       └── members/
│   │   │           └── [memberUid]/      # Empty directory
│   │   ├── calendar/
│   │   │   └── page.tsx                  # Calendar route (/calendar): monthly grid + hearings for selected day
│   │   ├── case/
│   │   │   └── page.tsx                  # Case Detail route (/case?id=...): hearings, notes, info, edit, delete
│   │   ├── cases/
│   │   │   ├── [id]/                     # Empty directory left over from removed dynamic route
│   │   │   └── page.tsx                  # Cases directory route (/cases): search, status filter tabs, sorted list
│   │   ├── favicon.ico                   # App favicon
│   │   ├── globals.css                   # Tailwind v4 theme variables, light/dark tokens, safe-area & motion CSS
│   │   ├── layout.tsx                    # Root layout wrapping AuthProvider -> AuthGate -> Toaster -> DataProvider -> BottomNav
│   │   ├── page.tsx                      # Today dashboard route (/): greeting, summary card, overdue/today/upcoming lists
│   │   ├── profile/
│   │   │   └── page.tsx                  # Profile route (/profile): display name, local photo, stats, dark mode, sign out
│   │   └── team/
│   │       └── accept/                   # Empty directory left over from removed team invite acceptance route
│   ├── components/
│   │   ├── add-case-sheet.tsx            # Bottom sheet form to create a new case (and optional initial hearing)
│   │   ├── add-hearing-dialog.tsx        # Modal dialog to create or edit a hearing
│   │   ├── auth-gate.tsx                 # Guards app routes behind AuthProvider loading spinner and LoginScreen
│   │   ├── bottom-nav.tsx                # Responsive navigation: desktop left sidebar (lg+) and mobile bottom bar
│   │   ├── case-card.tsx                 # Reusable case card with urgency bar, status chip, date, and Call/WhatsApp/Open buttons
│   │   ├── edit-case-sheet.tsx           # Bottom sheet form to edit an existing case
│   │   ├── login-screen.tsx              # Unauthenticated landing UI with Google Sign-In button and error banner
│   │   ├── summary-card.tsx              # Navy summary banner showing today+overdue hearing count and breakdown
│   │   └── ui/
│   │       ├── button.tsx                # Base UI Button component with CVA variants (used by dialog, sheet, toast)
│   │       ├── card.tsx                  # Base UI Card primitives (unused)
│   │       ├── dialog.tsx                # Base UI Dialog primitives (used by add-hearing-dialog.tsx)
│   │       ├── input.tsx                 # Base UI Input primitive (unused)
│   │       ├── label.tsx                 # Base UI Label primitive (unused)
│   │       ├── select.tsx                # Base UI Select primitives (unused)
│   │       ├── sheet.tsx                 # Base UI Sheet drawer primitives (used by add-case-sheet.tsx, edit-case-sheet.tsx)
│   │       ├── skeleton.tsx              # Skeleton loader primitive (unused)
│   │       ├── tabs.tsx                  # Base UI Tabs primitives (unused)
│   │       └── toast.tsx                 # Base UI Toast manager (`toast`) and `Toaster` component
│   └── lib/
│       ├── auth.tsx                      # AuthProvider & useAuth: Google Auth, profile displayName sync, local photo coordination
│       ├── firebase.ts                   # Firebase app, Firestore, Auth, and GoogleAuthProvider initialization
│       ├── profile-photo.ts              # IndexedDB CRUD + BroadcastChannel sync for device-local profile photos
│       ├── store.tsx                     # DataProvider & useStore: Firestore real-time subscriptions and Case/Hearing CRUD
│       ├── types.ts                      # TypeScript interfaces: Case and Hearing
│       └── utils.ts                      # Re-exports `cn` from `"cn"` (unused)
├── tsc-output.txt                        # Empty 0-byte debug log artifact (gitignored)
├── tsconfig.json                         # TypeScript compiler configuration (excludes node_modules and src/sw.ts)
├── tsconfig.tsbuildinfo                  # TypeScript incremental build cache (gitignored)
└── vercel.json                           # Vercel build config, /__/auth/* Firebase proxy rewrites, and security/cache headers
```

---

## 4. Architecture

AdvDiary 2.0 is a **pure client-side Single-Page Application (statically exported Multi-Page HTML)** backed directly by **Firebase Authentication** and **Cloud Firestore**. There is no custom backend server or Next.js API execution at runtime.

### Component & Service Architecture

```mermaid
flowchart TD
    Browser["Browser / Installed PWA"]
    SW["Service Worker (public/sw.js via Serwist)"]
    Vercel["Vercel Edge CDN / Static Host"]
    AuthProxy["Vercel Rewrite: /__/auth/*"]
    FirebaseHostingAuth["adv-diary-100ff.firebaseapp.com/__/auth/*"]
    FirebaseAuth["Firebase Authentication (Google OAuth)"]
    Firestore["Cloud Firestore (firestore.rules)"]
    IDB["IndexedDB (advdiary-local-profile)"]
    LS["localStorage (advdiary-theme)"]
    BC["BroadcastChannel (advdiary-local-profile-photo)"]

    Browser --> SW
    SW --> Vercel
    Browser -->|"Static HTML/JS/CSS"| Vercel
    Browser -->|"Mobile redirect OAuth"| AuthProxy
    AuthProxy --> FirebaseHostingAuth
    FirebaseHostingAuth --> FirebaseAuth
    Browser -->|"Desktop popup / token refresh"| FirebaseAuth
    Browser -->|"Real-time onSnapshot + CRUD"| Firestore
    Browser -->|"Save/Load photo Blob"| IDB
    Browser -->|"Cross-tab photo sync"| BC
    Browser -->|"Theme persistence"| LS
```

### React Provider Hierarchy & Routing

```mermaid
flowchart TD
    RootLayout["RootLayout (src/app/layout.tsx)"]
    AuthProvider["AuthProvider (src/lib/auth.tsx)"]
    AuthGate["AuthGate (src/components/auth-gate.tsx)"]
    LoginScreen["LoginScreen (src/components/login-screen.tsx)"]
    Toaster["Toaster (src/components/ui/toast.tsx)"]
    DataProvider["DataProvider (src/lib/store.tsx)"]
    Pages["Pages: / | /cases | /case?id=... | /calendar | /profile"]
    BottomNav["BottomNav (Sidebar lg+ / Bottom Bar mobile)"]

    RootLayout --> AuthProvider
    AuthProvider --> AuthGate
    AuthGate -->|"loading"| AuthSpinner["Full-screen Navy Spinner"]
    AuthGate -->|"!user"| LoginScreen
    AuthGate -->|"user != null"| Toaster
    Toaster --> DataProvider
    DataProvider -->|"!loaded"| StoreSpinner["Loading your cases... Spinner"]
    DataProvider -->|"loaded"| Pages
    DataProvider -->|"loaded"| BottomNav
```

### Real-Time Data Flow (`DataProvider` -> Firestore -> UI)

```mermaid
sequenceDiagram
    participant U as User / UI Page
    participant S as DataProvider (store.tsx)
    participant FS as Cloud Firestore
    participant R as firestore.rules

    S->>FS: onSnapshot(users/{uid}/cases orderBy createdAt desc)
    FS->>R: Verify request.auth.uid == uid
    R-->>FS: Allow read
    FS-->>S: Case documents snapshot
    loop For each non-deleted case
        S->>FS: onSnapshot(users/{uid}/cases/{caseId}/hearings orderBy date asc)
        FS-->>S: Hearing documents snapshot
    end
    S-->>U: Updated cases[] and hearings[] via useStore()
    U->>S: addHearing / updateHearing / deleteHearing
    S->>FS: setDoc / updateDoc / deleteDoc on hearingDoc
    FS-->>S: Write acknowledged
    S->>FS: updateDoc(caseDoc, { nextHearingDate, updatedAt: serverTimestamp() })
    FS-->>S: onSnapshot triggers UI re-render
```

---

## 5. File-by-File Explanation

### Root Configuration & Documentation Files

#### `package.json` (lines 1–44)
- **Purpose**: Defines project metadata (`name: "temp_app"`, `version: "0.1.0"`, `private: true`), npm scripts, dependencies, devDependencies, and dependency overrides.
- **Key Scripts**:
  - `dev`: `next dev`
  - `build`: `next build --webpack` (forces Webpack instead of Turbopack so `@serwist/next` compiles `src/sw.ts` into `public/sw.js`)
  - `start`: `serve --listen tcp://127.0.0.1:3000 out` (serves the static export directory locally)
  - `lint`: `eslint`
- **Dependencies**: See Section 2.

#### `next.config.ts` (lines 1–16)
- **Purpose**: Configures Next.js static export and Serwist service worker compilation.
- **Key Config**:
  - `withSerwistInit({ swSrc: "src/sw.ts", swDest: "public/sw.js", disable: process.env.NODE_ENV === "development" })` (lines 4–8).
  - `nextConfig`: `output: "export"` (line 11), `trailingSlash: false` (line 12), `turbopack: {}` (line 13).
- **Dependencies**: `next`, `@serwist/next`.

#### `tsconfig.json` (lines 1–34)
- **Purpose**: TypeScript compiler options.
- **Key Config**: `target: "ES2017"`, `strict: true`, `noEmit: true`, `moduleResolution: "bundler"`, `jsx: "react-jsx"`, `incremental: true`, path alias `@/*` -> `./src/*` (lines 21–23), excludes `["node_modules", "src/sw.ts"]` (line 33) so DOM lib checks don't collide with WebWorker `self` types in `src/sw.ts`.

#### `vercel.json` (lines 1–61)
- **Purpose**: Vercel deployment configuration, reverse proxy for Firebase Auth redirect helpers, and HTTP response headers.
- **Key Rules**:
  - `framework: "nextjs"`, `buildCommand: "npm run build"`, `installCommand: "npm ci"` (lines 3–5).
  - `rewrites` (lines 6–15): Proxies `/__/auth/:path*/` and `/__/auth/:path*` to `https://adv-diary-100ff.firebaseapp.com/__/auth/:path*`.
  - `headers` (lines 16–60):
    - `/(.*)`: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Strict-Transport-Security: max-age=31536000`.
    - `/sw.js`: `Cache-Control: no-cache, no-store, must-revalidate`.
    - `/__/auth/:path*`: overrides `X-Frame-Options` to `SAMEORIGIN` (required for Firebase auth iframe/handler).

#### `firebase.json` (lines 1–52)
- **Purpose**: Configures Firebase CLI targets (`firestore`, `hosting`, `emulators`).
- **Key Sections**:
  - `firestore` (lines 2–5): points to `firestore.rules` and `firestore.indexes.json`.
  - `hosting` (lines 6–38): serves `public: "out"`, `cleanUrls: true`, sets `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy`.
  - `emulators` (lines 39–51): `auth` port `9099`, `firestore` port `8080`, `ui` port `4000`, `singleProjectMode: true`.

#### `.firebaserc` (lines 1–5)
- **Purpose**: Maps Firebase CLI default project alias `"default"` to `"adv-diary-100ff"`.

#### `firestore.rules` (lines 1–208)
- **Purpose**: Enforces server-side authorization and schema validation in Cloud Firestore.
- **Key Functions & Matchers**:
  - `isSignedIn()` (line 10), `isAuthenticated()` (line 17), `isOwner(uid)` (line 22), `validStr(val, maxLen)` (line 27), `validOptStr(data, field, maxLen)` (line 32), `validDateOrNull(data, field)` (line 36), `validDeletedAt(data)` (line 42), `hasOnlyFields(data, fields)` (line 52).
  - `/profiles/{uid}` (lines 63–76), `/users/{uid}` (lines 82–85), `/users/{uid}/cases/{caseId}` (lines 87–192), `/users/{uid}/cases/{caseId}/hearings/{hId}` (lines 154–191), and denied collections `/invites/{documentId}`, `/auditLog/{logId}`, `/inviteLimits/{documentId}` (lines 196–206).

#### `firestore.indexes.json` (lines 1–31)
- **Purpose**: Declares 3 composite Firestore indexes (`cases` by `ownerId + status + nextHearingDate`, `cases` by `memberIds (CONTAINS) + status + nextHearingDate`, `hearings` by `caseId + date`). None of these composite queries are executed by the current codebase.

#### `.env.example` (lines 1–13)
- **Purpose**: Documents the 7 `NEXT_PUBLIC_FIREBASE_*` environment variables required by `src/lib/firebase.ts` and warns against putting Firebase Admin/service-account credentials in client env files.

#### `.env.local` & `.env.vercel`
- **Purpose**: Local and Vercel-pulled environment variable files (gitignored). Variable names inspected without reading values; see Section 11.

#### `.gitignore` (lines 1–69)
- **Purpose**: Excludes `node_modules`, `.pnp`, `.next/`, `out/`, `.firebase/`, `public/sw.js`, `build`, `android-twa/*` build/keystore outputs, `.env*` (except `!.env.example`), `.vercel`, `*.tsbuildinfo`, `next-env.d.ts`, `.vscode/`, `tsc-output.txt`, logs.

#### `components.json` (lines 1–25)
- **Purpose**: shadcn/ui generator configuration (`style: "base-nova"`, `rsc: true`, `tsx: true`, `css: "src/app/globals.css"`, `baseColor: "neutral"`, `iconLibrary: "lucide"`).

#### `eslint.config.mjs` (lines 1–19)
- **Purpose**: ESLint flat config combining `eslint-config-next/core-web-vitals` and `eslint-config-next/typescript`, ignoring `.next/**`, `out/**`, `build/**`, `public/sw.js`, and `next-env.d.ts`.

#### `postcss.config.mjs` (lines 1–7)
- **Purpose**: Enables `@tailwindcss/postcss` plugin for Tailwind CSS v4.

#### `next-env.d.ts` (lines 1–7)
- **Purpose**: Auto-generated Next.js TypeScript ambient type imports (`next`, `next/image-types/global`, `.next/types/*`).

#### `README.md` (lines 1–75)
- **Purpose**: Documents local development (`npm run dev`), static preview (`npm run build` + `npm run start`), Vercel deployment and mobile redirect `/__/auth/*` configuration, Firestore rule deployment (`firebase deploy --only firestore:rules,firestore:indexes --project adv-diary-100ff`), security guidance, and legacy `android-twa` APK build instructions. Contains an accidental duplicate paragraph on lines 29–30 in uncommitted local edits.

#### `AGENTS.md` (lines 1–9) & `CLAUDE.md` (lines 1)
- **Purpose**: `AGENTS.md` contains the `next dev`-managed reminder to consult `node_modules/next/dist/docs/` for Next.js 16 changes; `CLAUDE.md` imports `@AGENTS.md`.

#### `.vscode/settings.json` (lines 1–3)
- **Purpose**: Sets `"liveServer.settings.port": 5502` (used for previewing `preview.html`).

#### `preview.html` (lines 1–596)
- **Purpose**: Standalone static HTML/CSS/JS Phase 0 design mockup showcasing phone-framed screens (`Today`, `Case Detail`, `Add Case`) and a light/dark theme toggle (`showScreen`, `toggleCollapse`, `toggleDark`). Includes the legacy 5-tab bottom navigation (`Today`, `Cases`, `Calendar`, `Team`, `Profile`) and `Members` tab before team features were removed.

#### `tsc-output.txt` (0 bytes)
- **Purpose**: Empty leftover file from a past TypeScript check.

---

### `public/` & Service Worker Files

#### `public/manifest.json` (lines 1–23)
- **Purpose**: PWA Web App Manifest (`name: "AdvDiary 2.0"`, `short_name: "AdvDiary"`, `start_url: "/"`, `display: "standalone"`, `background_color: "#F8FAFC"`, `theme_color: "#0B2A5B"`, icons `/icons/advdiary-192.png` and `/icons/advdiary-512.png`).

#### `src/sw.ts` (lines 1–22)
- **Purpose**: Service worker source compiled by `@serwist/next` into `public/sw.js`.
- **Key Logic**: Instantiates `new Serwist({ precacheEntries: self.__SW_MANIFEST, skipWaiting: true, clientsClaim: true, navigationPreload: true, runtimeCaching: defaultCache })` and calls `serwist.addEventListeners()`.
- **Dependencies**: `@serwist/next/worker` (`defaultCache`), `serwist` (`Serwist`).

#### `public/sw.js`
- **Purpose**: Compiled, minified Serwist service worker bundle generated during production build (`gitignored`).

#### `public/icons/advdiary-192.png`, `public/icons/advdiary-512.png`, `src/app/favicon.ico`, `public/*.svg`
- **Purpose**: `advdiary-192.png` and `advdiary-512.png` are PWA launcher icons referenced by `public/manifest.json`. `src/app/favicon.ico` is the Next.js favicon. `file.svg`, `globe.svg`, `next.svg`, `vercel.svg`, `window.svg` are unused `create-next-app` template assets.

---

### Core Library Modules (`src/lib/`)

#### `src/lib/types.ts` (lines 1–32)
- **Purpose**: Defines core TypeScript data interfaces.
- **Exports**:
  - `Case` (lines 1–20): `id`, `clientName`, `caseNumber`, `court`, `status` (`'Active' | 'Closed'`), optional `clientPhone`, `caseType`, `oppositeParty`, `cnrNumber`, `stage`, `notes`, `nextHearingDate?: string | null`, `ownerId`, `members: Record<string, string>`, `memberIds: string[]`, `createdAt`, `updatedAt`, `deletedAt: string | null`.
  - `Hearing` (lines 22–32): `id`, `caseId`, `date`, optional `time`, `notes`, `result`, `completed: boolean`, `createdAt`, `updatedAt`.

#### `src/lib/utils.ts` (lines 1)
- **Purpose**: Re-exports `cn` from `"cn"`. Currently unused because `src/components/ui/*.tsx` import directly from `"cn"`.

#### `src/lib/firebase.ts` (lines 1–26)
- **Purpose**: Initializes singleton Firebase App, Firestore, Auth, and GoogleAuthProvider.
- **Key Behavior**:
  - Reads 7 `NEXT_PUBLIC_FIREBASE_*` env vars (lines 6–17).
  - Dynamically sets `authDomain` (lines 7–12): if running in a browser on any hostname other than `localhost` or `127.0.0.1`, uses `window.location.hostname` so mobile redirect sign-in keeps auth cookies/storage first-party via Vercel's `/__/auth/*` proxy; otherwise falls back to `process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`.
  - Exports `{ app, db, auth, googleProvider }` (line 26).
- **Dependencies**: `firebase/app`, `firebase/firestore`, `firebase/auth`.

#### `src/lib/profile-photo.ts` (lines 1–100)
- **Purpose**: Manages device-local profile photo blobs in IndexedDB and cross-tab change notifications.
- **Constants**: `DATABASE_NAME = "advdiary-local-profile"` (line 1), `STORE_NAME = "photos"` (line 2).
- **Key Functions**:
  - `openDatabase(): Promise<IDBDatabase>` (lines 9–22): Opens IndexedDB v1, creates `photos` object store with `keyPath: "uid"`.
  - `getLocalProfilePhoto(uid: string): Promise<Blob | null>` (lines 24–41): Reads photo `Blob` for `uid`.
  - `saveLocalProfilePhoto(uid: string, image: Blob): Promise<void>` (lines 43–61): Puts `{ uid, image }` into `photos` store.
  - `removeLocalProfilePhoto(uid: string): Promise<void>` (lines 63–81): Deletes record by `uid`.
  - `subscribeToLocalProfilePhotoChanges(uid: string, onChange: () => void): () => void` (lines 83–93): Listens on `BroadcastChannel("advdiary-local-profile-photo")` and invokes `onChange` when `event.data === uid`.
  - `notifyLocalProfilePhotoChanged(uid: string): void` (lines 95–100): Broadcasts `uid` to other tabs via `BroadcastChannel`.

#### `src/lib/auth.tsx` (lines 1–233)
- **Purpose**: React Context provider managing Firebase Auth session state, Google sign-in (popup/redirect), Firestore profile display name sync, and device-local profile photo URL lifecycle.
- **Exports**: `AuthProvider` (lines 47–227), `useAuth` (lines 229–233).
- **Internal Helper**: `shouldUseGoogleRedirect()` (lines 41–45) checks `navigator.userAgent` for mobile browsers (`/Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i`) or iPadOS desktop-mode Safari (`navigator.maxTouchPoints > 1 && /Macintosh/i`).
- **Context Value (`AuthCtx`, lines 26–37)**:
  - State: `user: User | null`, `displayName: string`, `photoURL: string` (object URL from IndexedDB blob), `profileError: string | null`, `loading: boolean`, `authError: string | null`.
  - `signInWithGoogle()` (lines 174–212): Sets `browserLocalPersistence`, calls `signInWithRedirect` on mobile/iPadOS or `signInWithPopup` on desktop, maps Firebase error codes (`auth/popup-closed-by-user`, `auth/cancelled-popup-request`, `auth/invalid-api-key`, `auth/operation-not-allowed`, `auth/unauthorized-domain`, `auth/popup-blocked`, `auth/web-storage-unsupported`, `auth/unsupported-persistence-type`) to user-friendly messages.
  - `updateDisplayName(name: string)` (lines 130–150): Trims and validates length `1..100`, requires `user.email`, writes `setDoc(..., { merge: true })` to `profiles/{uid}` with `displayName`, `email`, `photoURL: deleteField()`, `updatedAt: serverTimestamp()`.
  - `updateProfilePhoto(file: File | null)` (lines 152–172): Validates MIME type (`image/jpeg`, `image/png`, `image/webp`) and size (`<= 5 MB`), saves or removes in IndexedDB via `profile-photo.ts`, revokes previous `URL.createObjectURL` reference, creates new object URL, notifies other tabs via `BroadcastChannel`.
  - `logout()` (lines 214–217): Calls `signOut(auth)` and clears `user`.
- **Effects** (`useEffect`, lines 56–128): Subscribes to `onAuthStateChanged`, loads local photo + subscribes to `BroadcastChannel` + subscribes to `onSnapshot(doc(db, "profiles", u.uid))` with a `profileGeneration` counter to prevent stale async races; calls `getRedirectResult(auth)` once on mount to surface redirect auth errors.
- **Dependencies**: `firebase/auth`, `firebase/firestore`, `@/lib/firebase`, `@/lib/profile-photo`.

#### `src/lib/store.tsx` (lines 1–388)
- **Purpose**: React Context provider managing real-time Firestore subscriptions for the signed-in user's cases and hearings, plus all CRUD operations.
- **Exports**: `DataProvider` (lines 99–382), `useStore` (lines 384–388).
- **Internal Helpers**:
  - `genId()` (lines 17–21): Uses `crypto.randomUUID()` with fallback to `Math.random().toString(36) + Date.now().toString(36)`.
  - `nowISO()` (line 23), `toISO(val)` (lines 26–31): Converts Firestore `Timestamp` or string to ISO string.
  - `docToCase(id, data)` (lines 34–55), `docToHearing(id, data)` (lines 58–70).
  - Path builders (lines 73–78): `casesCol` (`users/{uid}/cases`), `caseDoc`, `hearingsCol` (`users/{uid}/cases/{caseId}/hearings`), `hearingDoc`.
- **Subscriptions (`useEffect`, lines 106–160)**:
  - Subscribes to `query(casesCol(uid), orderBy('createdAt', 'desc'))`.
  - For every non-deleted case (`!c.deletedAt`), maintains an `onSnapshot` listener on `query(hearingsCol(uid, c.id), orderBy('date', 'asc'))` in a `Map<string, Unsubscribe>`.
  - Detaches hearing listeners and prunes `hearings` state when a case is soft-deleted or removed.
  - Displays `toast.add({ type: 'error', ... })` on listener failures.
- **Methods (`StoreCtx`, lines 81–94)**:
  - `recalcNextHearing(uid, caseId, currentHearings)` (lines 163–169): Finds earliest uncompleted hearing (`!h.completed`) sorted ascending by `date` and updates `caseDoc.nextHearingDate` (or `null`) + `updatedAt: serverTimestamp()`.
  - `addCase(d)` (lines 172–234): Uses `writeBatch(db)` to create the case document (forcing `ownerId: uid`, `members: {}`, `memberIds: []`, `deletedAt: null`, `serverTimestamp()` timestamps) and, if `d.nextHearingDate` is provided, atomically creates `hearings/initial-${d.nextHearingDate}` with `completed: false`.
  - `ensureInitialHearing(caseId, date)` (lines 236–251): Runs a Firestore transaction (`runTransaction`) to create `hearings/initial-${date}` if it does not yet exist.
  - `updateCase(id, d)` (lines 253–271): Strips protected keys (`id`, `ownerId`, `members`, `memberIds`, `createdAt`), converts `undefined` values to `deleteField()`, sets `updatedAt: serverTimestamp()`, calls `updateDoc`.
  - `deleteCase(id)` (lines 273–276): Soft-deletes by setting `deletedAt: nowISO()` and `updatedAt: serverTimestamp()`.
  - `getCase(id)` (lines 278–279): Finds non-deleted case in `cases` state.
  - `getCaseHearings(caseId)` (lines 281–283): Filters `hearings` by `caseId` and sorts **descending** by `date`.
  - `addHearing(d)` (lines 286–322): Creates hearing doc via `setDoc`, then calls `recalcNextHearing`.
  - `updateHearing(id, d)` (lines 324–348): Looks up hearing in React state, strips `id`/`caseId`/`createdAt`, converts `undefined` to `deleteField()`, calls `updateDoc`, and calls `recalcNextHearing` if `completed` or `date` changed.
  - `deleteHearing(caseId, id)` (lines 350–356): Calls `deleteDoc`, then calls `recalcNextHearing`.
- **Loading Gate** (lines 359–369): Renders a full-screen `#0B2A5B` loading screen (`"Loading your cases…"`) until `loaded === true`. Exposes `cases: cases.filter(c => !c.deletedAt)` (line 373).
- **Dependencies**: `firebase/firestore`, `@/lib/firebase`, `@/lib/auth`, `@/components/ui/toast`, `./types`.

---

### App Router Pages & Global Layout (`src/app/`)

#### `src/app/layout.tsx` (lines 1–53)
- **Purpose**: Root Next.js App Router layout (`RootLayout`), font loading, PWA metadata/viewport, and global provider composition.
- **Details**: Loads `Inter` (`--font-sans`) and `Noto_Sans_Devanagari` (`--font-devanagari`), exports `metadata` and `viewport` (`themeColor: "#0B2A5B"`, `viewportFit: "cover"`), sets `<html lang="en" suppressHydrationWarning>`, includes Apple PWA meta tags and `<link rel="manifest" href="/manifest.json" />`, and wraps `{children}` inside `AuthProvider > AuthGate > Toaster > DataProvider` alongside `BottomNav` inside a `max-w-[1440px]` responsive container (`lg:ml-64`).

#### `src/app/globals.css` (lines 1–170)
- **Purpose**: Tailwind CSS v4 entry point, design system color/radius tokens (`:root` light mode, `.dark` dark mode), safe-area padding (`.pb-safe`, `.app-main`), FAB positioning (`.app-fab`), mobile 16px input zoom prevention (`@media (max-width: 639px)`), custom keyframe animations (`pageIn`, `rise-in`, `summary-in`, `login-in`, `fab-in`, `indicator-in`), and `prefers-reduced-motion` overrides.

#### `src/app/page.tsx` (lines 1–152)
- **Purpose**: Today dashboard (`TodayPage`, route `/`).
- **Key Logic**:
  - `grouped` (`useMemo`, lines 21–57): Aggregates uncompleted hearings (`!hearing.completed`) and active cases' `nextHearingDate` (deduplicated per `(caseId, date)`, preferring an existing hearing's `time`) into `overdue` (`date < today`), `todayList` (`isToday`), and `upcoming` (`today < date < today + 8 days`, i.e., next 7 days), sorted by `date` then `time`. Skips `Closed` cases.
  - `greeting` (lines 59–64): `"Good morning,"` (<12), `"Good afternoon,"` (<17), `"Good evening,"` (>=17).
  - Renders header with user avatar (`photoURL` or 2-letter initials fallback), `SummaryCard`, categorized `CaseCard` lists, empty state, gold `+` FAB, and `AddCaseSheet`.

#### `src/app/cases/page.tsx` (lines 1–95)
- **Purpose**: Searchable and filterable case directory (`CasesPage`, route `/cases`).
- **Key Logic**:
  - `filtered` (`useMemo`, lines 15–44): Filters by `filter` (`'all' | 'active' | 'closed'`), case-insensitive substring search across `clientName`, `caseNumber`, `court`, `oppositeParty`, `cnrNumber`, plus digit-normalized `clientPhone` matching.
  - Sorts results: upcoming `nextHearingDate >= today` first (earliest date first), then past `nextHearingDate < today` (most recent past date first), then cases without `nextHearingDate` sorted by `createdAt` descending.
  - Renders `CaseCard` with `showActions={false}`, gold `+` FAB, and `AddCaseSheet`.

#### `src/app/case/page.tsx` (lines 1–479)
- **Purpose**: Single case detail screen (`CaseDetailPage`, route `/case?id=<id>`).
- **Key Logic & Subcomponents**:
  - Reads `id` query parameter via `useSyncExternalStore(subscribeToLocation, getCaseIdFromLocation, getServerCaseId)` (lines 18–32).
  - `useEffect` (lines 51–67): Automatically calls `ensureInitialHearing(id, nextDate)` if `caseData.nextHearingDate` exists and has no matching hearing in `caseHearings`, guarding against duplicate attempts via `initialHearingAttempts` ref.
  - Handlers: `handleMarkDone` (lines 92–104), `handleDeleteHearing` (lines 106–117, uses `window.confirm`), `handleToggleStatus` (lines 119–130), `handleDeleteCase` (lines 132–144, uses `window.confirm` and `router.replace('/cases')`), `handleSaveNotes` (lines 146–157).
  - Tabs (`hearings | notes | info`): Hearings list with status chips (`Completed`, `Due today`, `Overdue`, `Upcoming`), inline Mark Done outcome form, Edit/Delete hearing buttons; Notes editor/viewer; Info key-value rows (`InfoRow`, lines 472–479).
  - Mounts `AddHearingDialog` and `EditCaseSheet`.

#### `src/app/calendar/page.tsx` (lines 1–125)
- **Purpose**: Monthly hearing calendar (`CalendarPage`, route `/calendar`).
- **Key Logic**:
  - Computes month days (`eachDayOfInterval`) and Sunday-based leading grid padding (`getDay(monthStart)`).
  - `hearingsByDate` (`useMemo`, lines 19–27): Maps `yyyy-MM-dd` -> `Hearing[]`.
  - Grid cells (lines 67–93): Counts distinct cases per day combining `hearingsByDate` and `cases.nextHearingDate`; renders up to 3 dots per day cell; highlights `hasOverdue` with `bg-red-status` dots when `day < startOfDay(new Date())` and either an uncompleted hearing exists on `key` or any case has `nextHearingDate === key`.
  - `selectedCases` (`useMemo`, lines 29–44): Lists cases matching `selectedDate` sorted alphabetically by `clientName`, navigating to `/case/?id=<id>` on click.

#### `src/app/profile/page.tsx` (lines 1–307)
- **Purpose**: Advocate profile, local photo manager, statistics, theme toggle, and sign out (`ProfilePage`, route `/profile`).
- **Key Logic**:
  - Theme subscription via `useSyncExternalStore(subscribeToTheme, getThemeSnapshot, () => false)` (lines 11–28); `toggleDark` (lines 48–52) writes `localStorage.setItem('advdiary-theme', ...)` and dispatches `advdiary-theme-change` event; `useEffect` (lines 44–46) toggles `document.documentElement.classList.toggle('dark', isDark)`.
  - `handleSaveName` (lines 64–88): Validates `1..100` chars and calls `updateDisplayName`.
  - `handlePhotoSelection` (lines 90–104), `handleSavePhoto` (lines 106–127), `handleRemovePhoto` (lines 129–147): Validates JPG/PNG/WebP `<= 5 MB`, previews via `URL.createObjectURL` (revoked on cleanup), persists via `updateProfilePhoto`.
  - Displays 4 `StatCard`s (`Active Cases`, `Closed Cases`, `Total Hearings`, `Completed`, lines 257–262, 300–307), Dark Mode switch, and Sign Out button.

---

### Custom Components (`src/components/`)

#### `src/components/auth-gate.tsx` (lines 1–27)
- **Purpose**: Blocks authenticated routes until Firebase Auth initializes and a user is signed in.
- **Exports**: `AuthGate({ children })`. Renders navy spinner while `loading === true`, `<LoginScreen />` when `!user`, or `{children}` when authenticated.

#### `src/components/login-screen.tsx` (lines 1–59)
- **Purpose**: Full-screen branded Google Sign-In screen (`LoginScreen`).
- **Behavior**: Consumes `useAuth()` (`signInWithGoogle`, `loading`, `authError`), displays `authError` banner if non-null, and renders `"Continue with Google"` button (`id="google-signin-btn"`).

#### `src/components/bottom-nav.tsx` (lines 1–77)
- **Purpose**: Adaptive navigation (`BottomNav`) for mobile and desktop.
- **Items**: `Today` (`/`), `Cases` (`/cases`), `Calendar` (`/calendar`), `Profile` (`/profile`) (lines 6–11). Active matching marks `/cases` active for both `/cases*` and `/case*` (line 18).
- **Layout**: Fixed left sidebar (`w-64`) on `lg:` (`>=1024px`) with Next `<Link>`s; fixed bottom navigation bar (`pb-safe`) below `lg:` using `router.push`.

#### `src/components/summary-card.tsx` (lines 1–22)
- **Purpose**: Navy banner card on TodayPage (`SummaryCard`).
- **Props**: `{ todayCount, overdueCount, upcomingCount }`. Displays `total = todayCount + overdueCount` under `"Today's hearings"` and a subtitle joining non-zero `"{overdueCount} overdue"` and `"{upcomingCount} upcoming"`.

#### `src/components/case-card.tsx` (lines 1–74)
- **Purpose**: Displays a case summary row (`CaseCard`) and exports `getCardType(c, hearingDate?)` (lines 9–16).
- **Props**: `{ caseData: Case; hearingTime?: string; hearingDate?: string; showActions?: boolean }`.
- **Card Types**: `'overdue'` (red), `'today'` (amber), `'active'` (green), `'closed'` (slate).
- **Interactions**: Clicking card or `Open` navigates to `/case/?id=<encodedId>`. When `showActions && caseData.clientPhone`, renders `Call` (`window.open('tel:...')`) and `WhatsApp` (`window.open('https://wa.me/...')`) buttons with `e.stopPropagation()`.

#### `src/components/add-case-sheet.tsx` (lines 1–233)
- **Purpose**: Bottom sheet modal (`AddCaseSheet`) for creating a new case.
- **Props**: `{ open: boolean; onOpenChange: (v: boolean) => void }`.
- **Constants**: `CASE_TYPES` (11 Indian legal categories, lines 7–10), `STAGES` (9 case stages, lines 12–15).
- **Behavior**: Validates required fields (`clientName`, `caseNumber`, `court`), enforces HTML `maxLength` attributes matching `firestore.rules` limits, calls `addCase(...)` with `status: 'Active'`, displays success/error toasts (mapping `permission-denied` and `unavailable`), resets form on close or save.

#### `src/components/edit-case-sheet.tsx` (lines 1–194)
- **Purpose**: Bottom sheet modal (`EditCaseSheet` + inner `EditCaseForm`) for editing an existing case.
- **Props**: `{ open: boolean; onOpenChange: (v: boolean) => void; caseData: Case }`.
- **Behavior**: Mounts `EditCaseForm` only when `open` is true so state initializes cleanly from `caseData`; validates required fields and exact character limits (`clientName <= 200`, `caseNumber <= 100`, `court <= 200`, `clientPhone <= 20`, `caseType <= 100`, `oppositeParty <= 200`, `cnrNumber <= 50`, `stage <= 100`, `notes <= 5000`); calls `updateCase(caseData.id, ...)`.

#### `src/components/add-hearing-dialog.tsx` (lines 1–160)
- **Purpose**: Modal dialog (`AddHearingDialog` + inner `HearingForm`) for scheduling a new hearing or editing an existing one.
- **Props**: `{ open: boolean; onOpenChange: (v: boolean) => void; caseId: string; existingHearing?: Hearing }`.
- **Behavior**: Defaults `date` to today (`yyyy-MM-dd`) and `time` to `'10:00 AM'` when creating; validates `date` required, `time <= 20`, `notes <= 2000`, `result <= 500`; calls `updateHearing` or `addHearing`.

---

### UI Primitives (`src/components/ui/`)

- `src/components/ui/button.tsx` (lines 1–57): Wraps `@base-ui/react/button` with `cva` variants (`default`, `outline`, `secondary`, `ghost`, `destructive`, `link`) and sizes (`default`, `xs`, `sm`, `lg`, `icon`, `icon-xs`, `icon-sm`, `icon-lg`). Used by `dialog.tsx`, `sheet.tsx`, and `toast.tsx`.
- `src/components/ui/dialog.tsx` (lines 1–160): Wraps `@base-ui/react/dialog` (`Dialog`, `DialogClose`, `DialogContent`, `DialogDescription`, `DialogFooter`, `DialogHeader`, `DialogOverlay`, `DialogPortal`, `DialogTitle`, `DialogTrigger`). Used by `add-hearing-dialog.tsx`.
- `src/components/ui/sheet.tsx` (lines 1–138): Wraps `@base-ui/react/dialog` as a slide-in drawer (`side: "top" | "right" | "bottom" | "left"`). Used by `add-case-sheet.tsx` and `edit-case-sheet.tsx`.
- `src/components/ui/toast.tsx` (lines 1–234): Wraps `@base-ui/react/toast`. Exports module-level `toast = ToastPrimitive.createToastManager()` (line 10) and `<Toaster>` (lines 200–215) with typed icons (`success`, `info`, `warning`, `error`, `loading`). Used across `layout.tsx`, `store.tsx`, `case/page.tsx`, `profile/page.tsx`, `add-case-sheet.tsx`, `edit-case-sheet.tsx`, `add-hearing-dialog.tsx`.
- `src/components/ui/card.tsx` (lines 1–102): Styled card container primitives. **Unused**.
- `src/components/ui/input.tsx` (lines 1–19): Wraps `@base-ui/react/input`. **Unused** (forms use native `<input>`).
- `src/components/ui/label.tsx` (lines 1–19): Styled `<label>`. **Unused**.
- `src/components/ui/select.tsx` (lines 1–200): Wraps `@base-ui/react/select`. **Unused** (forms use native `<select>`).
- `src/components/ui/skeleton.tsx` (lines 1–13): Pulse skeleton `<div>`. **Unused**.
- `src/components/ui/tabs.tsx` (lines 1–81): Wraps `@base-ui/react/tabs`. **Unused** (`case/page.tsx` uses custom tab buttons).

---

## 6. Features (End-to-End Flows)

### Feature 1: Google Sign-In & Session Initialization
1. User opens app -> `RootLayout` (`src/app/layout.tsx:34`) mounts `AuthProvider` (`loading = true`).
2. `AuthGate` (`src/components/auth-gate.tsx:9-20`) displays full-screen navy spinner while `AuthProvider`'s `useEffect` (`src/lib/auth.tsx:75-128`) awaits Firebase `onAuthStateChanged` and `getRedirectResult`.
3. If unauthenticated (`!user`), `AuthGate` renders `LoginScreen` (`src/components/login-screen.tsx`).
4. User clicks **"Continue with Google"** (`#google-signin-btn`) -> calls `signInWithGoogle()` (`src/lib/auth.tsx:174-212`).
5. `signInWithGoogle` calls `setPersistence(auth, browserLocalPersistence)` (`src/lib/auth.tsx:177`), then evaluates `shouldUseGoogleRedirect()` (`src/lib/auth.tsx:41-45`):
   - **Mobile / iPadOS**: Calls `signInWithRedirect(auth, googleProvider)`. Because `src/lib/firebase.ts:7-12` sets `authDomain` to `window.location.hostname`, OAuth navigates to `https://<app-host>/__/auth/handler`, which `vercel.json:6-15` proxies to `https://adv-diary-100ff.firebaseapp.com/__/auth/...`. After Google redirects back, `onAuthStateChanged` emits the signed-in `User` (and `getRedirectResult` catches any redirect errors).
   - **Desktop**: Calls `signInWithPopup(auth, googleProvider)`.
6. Once `user` is non-null, `AuthProvider` subscribes to `profiles/{uid}` (`onSnapshot`) and loads the local profile photo from IndexedDB, while `AuthGate` mounts `Toaster` and `DataProvider`.

### Feature 2: Today Dashboard (`/`)
1. `DataProvider` finishes initial `cases` snapshot (`loaded = true`).
2. `TodayPage` (`src/app/page.tsx`) computes `grouped` (`lines 21-57`):
   - Builds `appointmentsByCase` from all uncompleted `hearings`, keeping at most one entry per `(caseId, date)` and preferring a hearing with `time` if duplicate hearings share a date.
   - Iterates over non-deleted `cases`, skipping `status === 'Closed'`. If `c.nextHearingDate` is not already in `appointmentsByCase.get(c.id)`, injects `(c.nextHearingDate, undefined)`.
   - Buckets each `(case, date, time)` into `overdue` (`d < today`), `todayList` (`isToday(d)`), or `upcoming` (`d < addDays(today, 8)`). Sorts each bucket ascending by `date` then `time`.
3. Renders `SummaryCard` (`todayCount + overdueCount`) and `CaseCard` lists with Call (`tel:`), WhatsApp (`https://wa.me/...`), and Open (`/case/?id=...`) actions.

### Feature 3: Creating a Case (`AddCaseSheet`)
1. User taps the gold `+` FAB on `/` (`src/app/page.tsx:142`) or `/cases` (`src/app/cases/page.tsx:89`) -> sets `addOpen = true`.
2. User fills required fields (`clientName`, `caseNumber`, `court`) and optional fields (`clientPhone`, `caseType`, `oppositeParty`, `cnrNumber`, `stage`, `nextHearingDate`, `notes`), then clicks **Save Case** (`src/components/add-case-sheet.tsx:70-104`).
3. Client `validate()` checks trimmed non-empty required fields.
4. `addCase()` (`src/lib/store.tsx:172-234`) generates a UUID, builds Firestore payload with `ownerId: uid`, `members: {}`, `memberIds: []`, `deletedAt: null`, `createdAt: serverTimestamp()`, `updatedAt: serverTimestamp()`, and uses `writeBatch(db)`:
   - Writes `users/{uid}/cases/{caseId}`.
   - If `nextHearingDate` is non-empty, also writes `users/{uid}/cases/{caseId}/hearings/initial-${nextHearingDate}` with `completed: false`.
5. `firestore.rules` validates field names, lengths, types, date format, and server timestamps.
6. On commit, `onSnapshot` updates `cases` and registers a hearing listener for the new `caseId`; `AddCaseSheet` displays a success toast, resets fields, and closes.

### Feature 4: Searching, Filtering & Sorting Cases (`/cases`)
1. User navigates to `/cases` (`src/app/cases/page.tsx`).
2. Selecting a tab (`All`, `Active`, `Closed`) updates `filter` state; typing into the search input updates `search` state.
3. `filtered` (`lines 15-44`) filters by status, checks case-insensitive substring inclusion across `clientName`, `caseNumber`, `court`, `oppositeParty`, `cnrNumber`, and strips non-digits (`\D`) to match `clientPhone`.
4. Sorts matching cases: upcoming `nextHearingDate >= today` ascending, then past `nextHearingDate < today` descending, then cases with no `nextHearingDate` by `createdAt` descending.
5. Clicking any `CaseCard` navigates to `/case/?id=<encodeURIComponent(c.id)>`.

### Feature 5: Case Detail, Auto-Initial Hearing, Editing, Status Toggle & Soft Delete (`/case?id=...`)
1. Navigating to `/case/?id=<caseId>` mounts `CaseDetailPage` (`src/app/case/page.tsx`).
2. `useSyncExternalStore` reads `?id=` from `window.location.search`; `getCase(id)` and `getCaseHearings(id)` read from `DataProvider`.
3. `useEffect` (`src/app/case/page.tsx:51-67`) checks if `caseData.nextHearingDate` exists without a matching hearing in `caseHearings`. If so, `ensureInitialHearing(id, nextDate)` (`src/lib/store.tsx:236-251`) runs a Firestore transaction to create `hearings/initial-${nextDate}` if absent.
4. **Edit Case**: Tapping `Edit` opens `EditCaseSheet` (`src/components/edit-case-sheet.tsx`), which validates field lengths and calls `updateCase(id, ...)` (`undefined` fields become `deleteField()`).
5. **Notes**: Switching to `Notes` tab and tapping `Edit Notes` opens a `<textarea>`; `Save Notes` calls `updateCase(id, { notes: notesText })`.
6. **Close / Reopen**: Tapping `Close Case` / `Reopen Case` calls `updateCase(id, { status: next })`.
7. **Soft Delete**: Tapping `Delete` and confirming calls `deleteCase(id)` (`src/lib/store.tsx:273-276`), setting `deletedAt: nowISO()`. `DataProvider`'s snapshot listener detaches the case's hearing listener, filters it from `cases`, and `CaseDetailPage` redirects via `router.replace('/cases')`.

### Feature 6: Hearing Scheduling, Editing, Completion & Deletion
1. **Add/Edit Hearing**: Tapping `Add Hearing` or the pencil icon opens `AddHearingDialog` (`src/components/add-hearing-dialog.tsx`). Saving calls `addHearing` or `updateHearing` (`src/lib/store.tsx:286-348`).
2. **Mark Done**: On an uncompleted hearing card, tapping `Mark Done` reveals an inline outcome `<input>` (`markDoneResult`, `src/app/case/page.tsx:339-375`). Confirming calls `updateHearing(hId, { completed: true, result: markDoneResult.trim() || 'Completed' })`.
3. **Delete Hearing**: Tapping trash icon and confirming calls `deleteHearing(id, hId)` (`src/lib/store.tsx:350-356`), hard-deleting `users/{uid}/cases/{caseId}/hearings/{hId}` from Firestore.
4. **Next Hearing Sync**: `addHearing`, `updateHearing` (when `completed` or `date` changes), and `deleteHearing` each call `recalcNextHearing(uid, caseId, ...)` (`src/lib/store.tsx:163-169`) to set `caseDoc.nextHearingDate` to the earliest uncompleted hearing date or `null`.

### Feature 7: Monthly Calendar (`/calendar`)
1. `CalendarPage` (`src/app/calendar/page.tsx`) renders a 7-column Sunday–Saturday grid for `currentMonth` (default `new Date()`).
2. `ChevronLeft` / `ChevronRight` buttons shift `currentMonth` by 1 month and clear `selectedDate`.
3. Each day cell calculates distinct case count from `hearingsByDate` + `cases.nextHearingDate`, draws up to 3 indicator dots (red if `day < today` and either an uncompleted hearing exists or `caseData.nextHearingDate === key`), and highlights today / selected date.
4. Clicking a day sets `selectedDate`, rendering matching cases sorted alphabetically by `clientName`. Clicking a case navigates to `/case/?id=<id>`.

### Feature 8: Profile, Local Photo Storage & Theme (`/profile`)
1. **Display Name**: Clicking `Edit name` -> submitting form -> `updateDisplayName` writes `profiles/{uid}` in Firestore (`displayName`, `email`, `photoURL: deleteField()`, `updatedAt: serverTimestamp()`). `AuthProvider`'s `onSnapshot` updates `displayName` everywhere (including `TodayPage` header and `CaseDetailPage` Info tab).
2. **Profile Photo**: Selecting a JPG/PNG/WebP file (`<= 5 MB`) creates a preview URL; clicking `Save photo` stores the `Blob` in IndexedDB (`advdiary-local-profile` / `photos` / `uid`), updates `photoURL` object URL in `AuthProvider`, and broadcasts `uid` over `BroadcastChannel("advdiary-local-profile-photo")` so other open tabs reload the photo. Clicking `Remove` deletes the IndexedDB record and notifies tabs.
3. **Dark Mode**: `ProfilePage` reads `localStorage.getItem('advdiary-theme')` (falling back to `prefers-color-scheme: dark`) via `useSyncExternalStore`. Toggling writes `'dark'` or `'light'` to `localStorage`, dispatches custom `advdiary-theme-change` event, and toggles `.dark` on `document.documentElement`.
4. **Sign Out**: Clicking `Sign Out` calls `logout()` -> `signOut(auth)`, returning the UI to `LoginScreen`.

---

## 7. Data

### Entity Relationship Diagram

```mermaid
erDiagram
    AUTH_USER ||--o| PROFILE : "uid"
    AUTH_USER ||--o{ CASE : "users/{uid}/cases/{caseId}"
    CASE ||--o{ HEARING : "hearings/{hId}"
    AUTH_USER ||--o| LOCAL_PHOTO : "IndexedDB uid"

    PROFILE {
        string uid PK
        string displayName
        string email
        timestamp updatedAt
    }
    CASE {
        string id PK
        string clientName
        string caseNumber
        string court
        string status
        string clientPhone
        string caseType
        string oppositeParty
        string cnrNumber
        string stage
        string notes
        string nextHearingDate
        string ownerId
        map members
        array memberIds
        timestamp createdAt
        timestamp updatedAt
        string deletedAt
    }
    HEARING {
        string id PK
        string caseId FK
        string date
        string time
        string notes
        string result
        boolean completed
        timestamp createdAt
        timestamp updatedAt
    }
    LOCAL_PHOTO {
        string uid PK
        blob image
    }
```

### Cloud Firestore Schema & Rules Constraints

#### 1. `profiles/{uid}`
- **Access**: Read/Create/Update allowed only when `request.auth.uid == uid`; `delete: false`.
- **Allowed Fields (`hasOnlyFields`)**: `['displayName', 'email', 'photoURL', 'updatedAt']` (`firestore.rules:67`).
- **Validation**:
  - `displayName`: non-empty string, `1..100` chars.
  - `email`: non-empty string, `1..200` chars, must equal `request.auth.token.email`.
  - `photoURL`: optional string `<= 1000` chars (client writes `deleteField()`).
  - `updatedAt`: must equal `request.time` (`serverTimestamp()`).

#### 2. `users/{uid}`
- **Access**: `allow read, write: if false;` (`firestore.rules:84`). Container path only.

#### 3. `users/{uid}/cases/{caseId}`
- **Access**: Read/Create/Update allowed only when `request.auth.uid == uid`; `delete: false` (soft delete only).
- **Allowed Fields (`hasOnlyFields`)**: `clientName`, `caseNumber`, `court`, `status`, `nextHearingDate`, `ownerId`, `members`, `memberIds`, `createdAt`, `updatedAt`, `deletedAt`, `clientPhone`, `caseType`, `oppositeParty`, `cnrNumber`, `stage`, `notes`.
- **Field Constraints (`firestore.rules:93-148`)**:
  - `clientName`: required string `1..200`.
  - `caseNumber`: required string `1..100`.
  - `court`: required string `1..200`.
  - `status`: `'Active' | 'Closed'`.
  - `nextHearingDate`: optional `null` or `YYYY-MM-DD` (`^[0-9]{4}-[0-9]{2}-[0-9]{2}$`).
  - `ownerId`: must equal `uid` on create; immutable on update.
  - `members`: `{}` on create; immutable on update.
  - `memberIds`: `[]` on create; immutable on update.
  - `createdAt`: `request.time` on create; immutable on update.
  - `updatedAt`: `request.time` on create and update.
  - `deletedAt`: `null` on create; on update `null` or ISO UTC string `<= 40` chars matching `^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*Z$`.
  - Optional strings: `clientPhone` (`<= 20`), `caseType` (`<= 100`), `oppositeParty` (`<= 200`), `cnrNumber` (`<= 50`), `stage` (`<= 100`), `notes` (`<= 5000`).

#### 4. `users/{uid}/cases/{caseId}/hearings/{hId}`
- **Access**: Read/Create/Update/Delete allowed when `request.auth.uid == uid`.
- **Allowed Fields (`hasOnlyFields`)**: `caseId`, `date`, `time`, `notes`, `result`, `completed`, `createdAt`, `updatedAt`.
- **Field Constraints (`firestore.rules:160-188`)**:
  - `caseId`: must equal parent `{caseId}` on create; immutable on update.
  - `date`: required string matching `^[0-9]{4}-[0-9]{2}-[0-9]{2}$` (`<= 10` chars).
  - `completed`: must be `false` on create; `bool` on update.
  - `createdAt`: `request.time` on create; immutable on update.
  - `updatedAt`: `request.time` on create and update.
  - Optional strings: `time` (`<= 20`), `notes` (`<= 2000`), `result` (`<= 500`).

#### 5. Locked-Down Collections (`firestore.rules:196-206`)
- `invites/{documentId}`, `auditLog/{logId}`, `inviteLimits/{documentId}`: `allow read, write: if false;`.

### Browser Local Storage & State Management
- **IndexedDB (`src/lib/profile-photo.ts`)**: Database `advdiary-local-profile` (v1), object store `photos` (`keyPath: "uid"`), stores `{ uid: string, image: Blob }`.
- **`localStorage`**: Key `advdiary-theme` storing `'dark'` or `'light'`.
- **`BroadcastChannel`**: Channel `advdiary-local-profile-photo` emitting `uid: string` on photo save/delete.
- **React Contexts**:
  - `AuthContext` (`src/lib/auth.tsx`): holds `user`, `displayName`, `photoURL`, `profileError`, `loading`, `authError`.
  - `DataProvider` (`src/lib/store.tsx`): holds `cases` (filtered to `!c.deletedAt` when exposed), `hearings`, `loaded`.
  - `ToastPrimitive` (`src/components/ui/toast.tsx`): module-level `toast` manager driving `<Toaster>`.

---

## 8. APIs & External Services

### Server API Routes
- **None**. Because `next.config.ts:11` sets `output: "export"`, there is no Node.js runtime or Next.js Route Handlers. Empty directories under `src/app/api/team/invites/accept` and `src/app/api/team/members/[memberUid]` contain no files.

### External Service 1: Firebase Authentication (`firebase/auth`)
- **Initialisation**: `getAuth(app)` and `new GoogleAuthProvider()` in `src/lib/firebase.ts:23-24`.
- **Operations (`src/lib/auth.tsx`)**:
  - `onAuthStateChanged(auth, callback)` (`line 75`): Subscribes to sign-in/sign-out state changes.
  - `getRedirectResult(auth)` (`line 112`): Processes OAuth redirect errors on mount.
  - `setPersistence(auth, browserLocalPersistence)` (`line 177`): Persists session in local browser storage.
  - `signInWithRedirect(auth, googleProvider)` (`line 179`): Used on mobile/iPadOS browsers.
  - `signInWithPopup(auth, googleProvider)` (`line 182`): Used on desktop browsers.
  - `signOut(auth)` (`line 215`): Ends the Firebase session.
- **Error Codes Handled**:
  - `auth/popup-closed-by-user`, `auth/cancelled-popup-request` (silently ignored)
  - `auth/invalid-api-key` or `api-key-not-valid`
  - `auth/operation-not-allowed`
  - `auth/unauthorized-domain` (reports `window.location.hostname` in uncommitted working copy)
  - `auth/popup-blocked`
  - `auth/web-storage-unsupported`, `auth/unsupported-persistence-type`

### External Service 2: Vercel Auth Reverse Proxy (`vercel.json`)
- **Rewrites (`vercel.json:6-15`)**:
  - `GET/POST /__/auth/:path*/` -> `https://adv-diary-100ff.firebaseapp.com/__/auth/:path*`
  - `GET/POST /__/auth/:path*` -> `https://adv-diary-100ff.firebaseapp.com/__/auth/:path*`
- **Purpose**: Keeps Firebase OAuth redirect handler (`/__/auth/handler`) and iframe assets on the same origin as the Vercel deployment so mobile browsers with third-party storage partitioning can complete `signInWithRedirect`.

### External Service 3: Cloud Firestore (`firebase/firestore`)
| Operation | Target Path | Trigger | Payload / Query | Errors Handled |
| :--- | :--- | :--- | :--- | :--- |
| `onSnapshot` | `profiles/{uid}` | `AuthProvider` mount when signed in (`src/lib/auth.tsx:95-109`) | Reads `displayName` | Sets `profileError` string |
| `setDoc(..., { merge: true })` | `profiles/{uid}` | `updateDisplayName` (`src/lib/auth.tsx:138-147`) | `{ displayName, email, photoURL: deleteField(), updatedAt: serverTimestamp() }` | Throws; caught in `ProfilePage` (shows `error.code` or `error.message`) |
| `onSnapshot` | `users/{uid}/cases` | `DataProvider` mount (`src/lib/store.tsx:111-154`) | `orderBy('createdAt', 'desc')` | Sets `loaded = true` + error toast |
| `onSnapshot` | `users/{uid}/cases/{caseId}/hearings` | Per active case in `DataProvider` (`src/lib/store.tsx:129-145`) | `orderBy('date', 'asc')` | Error toast (`Could not load hearings`) |
| `writeBatch` (`set` x1 or x2) | `cases/{id}` (+ `hearings/initial-{date}`) | `addCase` (`src/lib/store.tsx:198-210`) | Case payload + optional initial hearing (`completed: false`) | Caught in `AddCaseSheet`: maps `permission-denied`, `unavailable`, or generic `code` |
| `runTransaction` (`get` + `set`) | `hearings/initial-{date}` | `ensureInitialHearing` (`src/lib/store.tsx:240-250`) | Creates hearing if `!existing.exists()` | Caught in `CaseDetailPage`: ignores `already-exists`, toasts other codes |
| `updateDoc` | `cases/{id}` | `updateCase` (`src/lib/store.tsx:270`), `deleteCase` (`line 275`), `recalcNextHearing` (`line 168`) | Partial fields (`undefined` -> `deleteField()`) or `{ deletedAt }` or `{ nextHearingDate }` + `updatedAt: serverTimestamp()` | Caught in `EditCaseSheet` / `CaseDetailPage` with error toast |
| `setDoc` | `hearings/{hId}` | `addHearing` (`src/lib/store.tsx:304`) | `{ caseId, date, completed: false, createdAt, updatedAt, time?, notes?, result? }` | Caught in `AddHearingDialog` with error toast |
| `updateDoc` | `hearings/{hId}` | `updateHearing` (`src/lib/store.tsx:339`) | Partial hearing fields (`undefined` -> `deleteField()`) + `updatedAt` | Caught in `AddHearingDialog` / `CaseDetailPage` with error toast |
| `deleteDoc` | `hearings/{hId}` | `deleteHearing` (`src/lib/store.tsx:353`) | Deletes document, then calls `recalcNextHearing` | Caught in `CaseDetailPage` with error toast |

### External Client URL Schemes (`CaseCard` & `CaseDetailPage`)
- **Phone Dialer**: `tel:${caseData.clientPhone}` (`src/components/case-card.tsx:35`, `src/app/case/page.tsx:219`).
- **WhatsApp Deep Link**: `https://wa.me/${caseData.clientPhone.replace(/[^0-9]/g, '')}` (`src/components/case-card.tsx:39`, `src/app/case/page.tsx:223`).

---

## 9. Authentication and Security

### How Authentication Works
1. **Identity Provider**: Google OAuth via Firebase Authentication (`GoogleAuthProvider` in `src/lib/firebase.ts:24`).
2. **Persistence**: Explicitly set to `browserLocalPersistence` before sign-in (`src/lib/auth.tsx:177`).
3. **Desktop vs. Mobile Flow**:
   - Desktop uses `signInWithPopup` (`src/lib/auth.tsx:182`).
   - Mobile user agents and iPadOS (`maxTouchPoints > 1 && /Macintosh/i`) use `signInWithRedirect` (`src/lib/auth.tsx:41-45,178-180`) paired with first-party `authDomain = window.location.hostname` (`src/lib/firebase.ts:7-12`) and Vercel's `/__/auth/*` rewrites (`vercel.json:6-15`).
4. **Route Protection**: `AuthGate` (`src/components/auth-gate.tsx`) prevents `Toaster`, `DataProvider`, and page routes from mounting until `user !== null`.

### Authorization & Data Validation (`firestore.rules`)
- **Default Deny**: No wildcard rule exists; any unmatched path is denied (`firestore.rules:56-59`).
- **Owner Isolation**:
  - `profiles/{uid}`: `request.auth != null && request.auth.uid == uid`; `delete: false`.
  - `users/{uid}/cases/{caseId}` and `hearings/{hId}`: `request.auth != null && request.auth.uid == uid`.
- **Schema & Integrity Enforcement**:
  - Strict field allowlists (`hasOnlyFields`) on `profiles`, `cases`, and `hearings`.
  - String length caps (`clientName <= 200`, `caseNumber <= 100`, `court <= 200`, `notes <= 5000`, hearing `notes <= 2000`, `result <= 500`, `displayName <= 100`, `email <= 200`).
  - Date regex validation (`^[0-9]{4}-[0-9]{2}-[0-9]{2}$`) for `nextHearingDate` and hearing `date`.
  - Server-enforced timestamps (`createdAt == request.time`, `updatedAt == request.time`).
  - Immutability on update for `ownerId`, `members`, `memberIds`, `createdAt` (cases) and `caseId`, `createdAt` (hearings).
  - Hard deletion of cases blocked (`allow delete: if false;` on line 151); soft deletion enforced via `deletedAt` regex (`^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*Z$`).
  - Email binding on `profiles/{uid}` (`request.resource.data.email == request.auth.token.email`, line 71).

### Transport & HTTP Security Headers
Configured in `vercel.json:16-60` (and mirrored in `firebase.json:9-31` except HSTS):
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: DENY` (overridden to `SAMEORIGIN` on `/__/auth/:path*` in `vercel.json:52-58`)
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Strict-Transport-Security: max-age=31536000` (Vercel only)
- `Cache-Control: no-cache, no-store, must-revalidate` on `/sw.js` (Vercel only)

### Security Weaknesses & Risks
1. **Removed `email_verified` Enforcement**: Commit `9f2415e` replaced `isVerified()` (`request.auth.token.email_verified == true`) with `isAuthenticated()` (`request.auth != null`) (`firestore.rules:10-20`). If non-Google or unverified auth providers are ever enabled in Firebase Console, unverified accounts could write to Firestore (though `profiles/{uid}` still checks `request.auth.token.email is string`).
2. **Missing `Content-Security-Policy` (CSP)**: Neither `vercel.json` nor `firebase.json` defines a `Content-Security-Policy` header, leaving the static app without script/connect/frame-ancestors CSP defense-in-depth against XSS.
3. **Tabnabbing on External Anchor**: `src/app/case/page.tsx:223` uses `<a href={...} target="_blank">` for WhatsApp without `rel="noopener noreferrer"`.
4. **Hardcoded Firebase Hosting Origin in `vercel.json`**: `vercel.json:9,13` hardcodes `https://adv-diary-100ff.firebaseapp.com/__/auth/:path*`. Deploying with a different Firebase project requires editing `vercel.json`.
5. **Client-Supplied `deletedAt` Timestamp**: `deleteCase` (`src/lib/store.tsx:275`) writes `deletedAt: nowISO()` (client clock) rather than `serverTimestamp()`, and `firestore.rules:42-50` accepts any ISO-like UTC string `<= 40` chars matching `^[0-9]{4}-[0-9]{2}-[0-9]{2}T.*Z$` (for example, `'2026-01-01TfooZ'` passes the regex).
6. **No Firebase App Check**: App Check is not configured in `src/lib/firebase.ts`, so anyone with the public Firebase config could hit Auth/Firestore endpoints directly (still subject to `firestore.rules` per-user isolation).
7. **Unscoped `deletedAt` Restoration**: `firestore.rules:130-134` allows `deletedAt` to be set back to `null` by the owner on update (soft-undelete via API), though no UI exists for it.
8. **Environment Secret Hygiene**: `.env.local` contains `VERCEL_OIDC_TOKEN` (`[REDACTED]`, gitignored). `NEXT_PUBLIC_FIREBASE_*` keys are intentionally public client identifiers (`README.md:29,73`) and rely on Google Cloud Console API key restrictions (**UNCONFIRMED** whether restrictions are applied in Google Cloud Console).

---

## 10. UI: Screens, Components, and Navigation

### Design System (`src/app/globals.css`)
- **Palette**: Navy primary (`#0B2A5B` `--color-navy-900`, `#0D3270`, `#1649A0`, `#1E5CC7`), Gold accent (`#F59E0B` `--color-gold-400`, `#D97706` `--color-gold-500`), Slate neutrals (`#F8FAFC` background, `#1E293B` foreground), semantic status colors (`#16A34A` green, `#D97706` amber, `#DC2626` red). Dark mode (`.dark`) switches background to `#0B1220` and cards to `#141E30`.
- **Typography**: `Inter` (`--font-sans`) + `Noto_Sans_Devanagari` (`--font-devanagari`) for Hindi/Marathi Devanagari text rendering (`src/app/layout.tsx:10-11`).

### Navigation (`src/components/bottom-nav.tsx`)
- **Desktop (`>= 1024px`, `lg:flex`)**: Fixed left sidebar (`w-64`) with `AdvDiary` brand header (`Scale` icon), `Workspace` nav links (`Today` `/`, `Cases` `/cases`, `Calendar` `/calendar`, `Profile` `/profile`), and bottom tagline card.
- **Mobile (`< 1024px`, `lg:hidden`)**: Fixed bottom navigation bar with safe-area padding (`pb-safe`) and active indicator pill (`.nav-indicator`).
- **Active State Rule**: `Cases` stays highlighted on both `/cases*` and `/case*` (`src/components/bottom-nav.tsx:18`).

### Screens
1. **Loading Gate (`AuthGate` / `DataProvider`)**: Full-screen `#0B2A5B` screen with scales emoji `⚖️` and spinner (`src/components/auth-gate.tsx:10-19`, `src/lib/store.tsx:359-369`).
2. **Login Screen (`src/components/login-screen.tsx`)**: Gradient navy card with `AdvDiary` logo, error alert box (`authError`), and `"Continue with Google"` button.
3. **Today (`/`, `src/app/page.tsx`)**:
   - Header: Time-based greeting, advocate `displayName`, formatted date (`EEEE, d MMMM yyyy`), circular profile avatar (photo or 2-letter initials).
   - `SummaryCard` (`src/components/summary-card.tsx`): Displays `todayCount + overdueCount` and subtitle (`X overdue · Y upcoming`).
   - Sections: `Overdue (N)`, `Today`, `Upcoming (next 7 days)` using `CaseCard` (`showActions={true}`).
   - Empty state: `"No upcoming hearings"`.
   - Floating Action Button (`.app-fab`) opening `AddCaseSheet`.
4. **Cases (`/cases`, `src/app/cases/page.tsx`)**:
   - Title + total case count.
   - Search bar (`Search name, phone, case no., opposite party, CNR…`).
   - Filter pill tabs: `All (N)`, `Active (N)`, `Closed (N)`.
   - Sorted `CaseCard` list (`showActions={false}`).
   - Floating Action Button opening `AddCaseSheet`.
5. **Case Detail (`/case?id=<id>`, `src/app/case/page.tsx`)**:
   - Navy Hero Header: `Back` button (`router.back()`), `Edit` (`EditCaseSheet`), `Delete` button, status badge (`Active` / `Closed`), client name, `caseNumber · court`, `vs. oppositeParty`, tag pills (`caseType`, `stage`, `CNR: ...`), and quick action pills (`Call`, `WhatsApp`, `Close Case` / `Reopen Case`).
   - Tab bar (`Hearings`, `Notes`, `Info`):
     - `Hearings`: `+ Add Hearing` button (`AddHearingDialog`), chronological (newest-first) hearing cards with status chip (`Completed`, `Due today`, `Overdue`, `Upcoming`), edit/delete icons, notes, result, and inline `Mark Done` -> outcome input -> `Confirm Done`.
     - `Notes`: `Edit Notes` toggle -> `<textarea>` + `Save Notes` / `Cancel`, or formatted notes card (`whitespace-pre-wrap`).
     - `Info`: `InfoRow` cards for Status, Case Number, Court, Opposite Party, Case Type, Stage, CNR Number, Client Phone, Next Hearing, Owner, Created.
6. **Calendar (`/calendar`, `src/app/calendar/page.tsx`)**:
   - Header + Month switcher (`<` `MMMM yyyy` `>`).
   - 7-column calendar card with weekday initials (`S M T W T F S`), day numbers, today highlight (`bg-gold-400/15`), selected day highlight (`bg-navy-900`), and up to 3 dot indicators per day.
   - Selected date case cards (clicking navigates to `/case/?id=...`).
7. **Profile (`/profile`, `src/app/profile/page.tsx`)**:
   - Profile card: Avatar preview, inline display name editor (`Edit name`), Google email + `"Signed in with Google"` badge, local photo controls (`Add profile photo` / `Change photo`, `Save photo`, `Remove`), device-local notice.
   - 2x2 Stats Grid: `Active Cases`, `Closed Cases`, `Total Hearings`, `Completed`.
   - Settings card: `Dark Mode` toggle switch and `Sign Out` action.

---

## 11. Configuration, Setup, Build & Deployment

### Environment Variables
| Variable Name | Source Files | Purpose | Value Status |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | `.env.example`, `.env.local`, `.env.vercel`, `src/lib/firebase.ts:6` | Firebase Web API key (public browser config; restrict in GCP Console) | `[REDACTED]` |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | `.env.example`, `.env.local`, `.env.vercel`, `src/lib/firebase.ts:12` | Fallback Firebase auth domain for `localhost`/`127.0.0.1` | `[REDACTED]` |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | `.env.example`, `.env.local`, `.env.vercel`, `src/lib/firebase.ts:13` | Firebase project ID (`adv-diary-100ff` in `.firebaserc` / `vercel.json`) | `[REDACTED]` |
| `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET` | `.env.example`, `.env.local`, `.env.vercel`, `src/lib/firebase.ts:14` | Firebase Storage bucket identifier (unused at runtime) | `[REDACTED]` |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | `.env.example`, `.env.local`, `.env.vercel`, `src/lib/firebase.ts:15` | Firebase Cloud Messaging sender ID | `[REDACTED]` |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | `.env.example`, `.env.local`, `.env.vercel`, `src/lib/firebase.ts:16` | Firebase Web App ID | `[REDACTED]` |
| `NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID` | `.env.example`, `.env.local`, `.env.vercel`, `src/lib/firebase.ts:17` | Optional Google Analytics measurement ID | `[REDACTED]` |
| `VERCEL_OIDC_TOKEN` | `.env.local` (pulled via Vercel CLI) | Local Vercel OIDC token (unused by app build) | `[REDACTED]` |

### Setup, Run, Build & Deploy Steps (from `package.json`, `README.md`, `vercel.json`, `firebase.json`)
1. **Local Setup**:
   - Copy `.env.example` to `.env.local` and populate all `NEXT_PUBLIC_FIREBASE_*` values from Firebase Console.
   - Install dependencies: `npm ci` (or `npm install`).
2. **Development Server**:
   - `npm run dev` (runs `next dev`; Serwist service worker is disabled when `NODE_ENV === "development"` per `next.config.ts:7`).
3. **Lint**:
   - `npm run lint` (runs `eslint`).
4. **Production Build (Static Export + Service Worker)**:
   - `npm run build` (runs `next build --webpack`, generating `out/` and compiling `src/sw.ts` -> `public/sw.js`).
5. **Local Production Preview**:
   - `npm run start` (runs `serve --listen tcp://127.0.0.1:3000 out`).
6. **Deploy Firestore Rules & Indexes**:
   - `firebase deploy --only firestore:rules,firestore:indexes --project adv-diary-100ff` (`README.md:37`).
7. **Deploy Web App (Vercel — Primary)**:
   - Connect `trendingshortsltr-cyber/Advwebapp` `main` branch to Vercel (`README.md:27`).
   - Add `NEXT_PUBLIC_FIREBASE_*` environment variables in Vercel project settings.
   - Add every production hostname to **Firebase Authentication > Settings > Authorized domains**, and add `https://<hostname>/__/auth/handler` to the Google OAuth client's authorized redirect URIs (`README.md:32`).
8. **Deploy Web App (Firebase Hosting — Alternative)**:
   - Configured in `firebase.json:6-38` to serve `out/` (`firebase deploy --only hosting --project adv-diary-100ff`, **UNCONFIRMED** whether actively used alongside Vercel).

---

## 12. Core Logic & Business Rules

### 1. Mobile vs. Desktop Google Auth & First-Party `authDomain`
Mobile browsers partition third-party storage, which breaks `signInWithRedirect` when `authDomain` points to `*.firebaseapp.com`. The app solves this by dynamically overriding `authDomain` to `window.location.hostname` on non-localhost hosts (`src/lib/firebase.ts:7-12`) and choosing redirect on mobile/iPadOS (`src/lib/auth.tsx:41-45`):

```ts
// src/lib/firebase.ts:7-12
authDomain:
  typeof window !== "undefined" &&
  window.location.hostname !== "localhost" &&
  window.location.hostname !== "127.0.0.1"
    ? window.location.hostname
    : process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,

// src/lib/auth.tsx:41-45
function shouldUseGoogleRedirect() {
  const userAgent = navigator.userAgent;
  return /Android|iPhone|iPad|iPod|IEMobile|Opera Mini|Mobile/i.test(userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/i.test(userAgent));
}
```

### 2. Today Agenda Grouping & Deduplication (`src/app/page.tsx:21-57`)
Uncompleted hearings are grouped per `(caseId, date)` so a case with both a `nextHearingDate` and an uncompleted hearing on the same date is shown once (preserving `hearing.time`), while Closed cases are excluded:

```ts
// src/app/page.tsx:28-50
for (const hearing of hearings) {
  if (hearing.completed) continue;
  const appointments = appointmentsByCase.get(hearing.caseId) || new Map();
  if (!appointments.has(hearing.date) || (!appointments.get(hearing.date) && hearing.time)) {
    appointments.set(hearing.date, hearing.time);
  }
  appointmentsByCase.set(hearing.caseId, appointments);
}

for (const c of cases) {
  if (c.status === 'Closed') continue;
  const appointments = appointmentsByCase.get(c.id) || new Map();
  if (c.nextHearingDate && !appointments.has(c.nextHearingDate)) {
    appointments.set(c.nextHearingDate, undefined);
  }
  for (const [date, time] of appointments) {
    const d = parseISO(date);
    const item = { c, time, date };
    if (isBefore(d, today)) overdue.push(item);
    else if (isToday(d)) todayList.push(item);
    else if (isBefore(d, addDays(today, 8))) upcoming.push(item);
  }
}
```

### 3. Cases Directory Search & Multi-Tier Sort (`src/app/cases/page.tsx:19-43`)
Phone queries strip non-digits; sorting places upcoming cases (`>= today`) ascending first, then past cases (`< today`) descending, then undated cases by `createdAt` descending:

```ts
// src/app/cases/page.tsx:31-43
const today = format(new Date(), 'yyyy-MM-dd');
return [...list].sort((a, b) => {
  const aDate = a.nextHearingDate;
  const bDate = b.nextHearingDate;
  if (!aDate && !bDate) return b.createdAt.localeCompare(a.createdAt);
  if (!aDate) return 1;
  if (!bDate) return -1;

  const aUpcoming = aDate >= today;
  const bUpcoming = bDate >= today;
  if (aUpcoming !== bUpcoming) return aUpcoming ? -1 : 1;
  return aUpcoming ? aDate.localeCompare(bDate) : bDate.localeCompare(aDate);
});
```

### 4. `nextHearingDate` Recalculation & Initial Hearing Backfill (`src/lib/store.tsx`)
Whenever a hearing is added, edited (`completed`/`date`), or deleted, `recalcNextHearing` (`src/lib/store.tsx:163-169`) sets `nextHearingDate` to the earliest uncompleted hearing's date (or `null`):

```ts
// src/lib/store.tsx:163-169
const recalcNextHearing = useCallback(async (uid: string, caseId: string, currentHearings: Hearing[]) => {
  const upcoming = currentHearings
    .filter(h => h.caseId === caseId && !h.completed)
    .sort((a, b) => a.date.localeCompare(b.date));
  const nextDate = upcoming[0]?.date || null;
  await updateDoc(caseDoc(uid, caseId), { nextHearingDate: nextDate, updatedAt: serverTimestamp() });
}, []);
```

When viewing a case in `CaseDetailPage` (`src/app/case/page.tsx:51-67`), if `caseData.nextHearingDate` has no corresponding `Hearing` document, `ensureInitialHearing` creates `hearings/initial-${date}` inside a Firestore transaction (`src/lib/store.tsx:236-251`).

### 5. `CaseCard` Urgency Classification (`src/components/case-card.tsx:9-16`)
Determines visual strip color and status chip (`closed` > `today` > `overdue` > `active`):

```ts
// src/components/case-card.tsx:9-16
function getCardType(c: Case, hearingDate = c.nextHearingDate): CardType {
  if (c.status === 'Closed') return 'closed';
  if (!hearingDate) return 'active';
  const d = parseISO(hearingDate);
  if (isToday(d)) return 'today';
  if (isBefore(d, startOfDay(new Date()))) return 'overdue';
  return 'active';
}
```

---

## 13. Problems, Bugs, Incomplete Features & Risks

### Functional Bugs & Race Conditions
1. **Delete-Hearing Auto-Recreation Race Condition (`src/app/case/page.tsx:51-67` & `src/lib/store.tsx:350-356`)**:
   - `deleteHearing` runs `deleteDoc(hearingDoc(...))` first, and only afterward calls `recalcNextHearing` (`updateDoc(caseDoc(...))`).
   - If the user deletes a hearing whose date matches `caseData.nextHearingDate` (and `ensureInitialHearing` has not yet run during that component mount), Firestore's hearing `onSnapshot` fires immediately after `deleteDoc` while `caseData.nextHearingDate` still holds the deleted date. `CaseDetailPage`'s `useEffect` sees `caseData.nextHearingDate` with no matching hearing and calls `ensureInitialHearing(id, nextDate)`, **re-creating `initial-${nextDate}` right after the user deleted it**.
2. **Dark Mode Resets on Reload Outside `/profile` (`src/app/layout.tsx` vs `src/app/profile/page.tsx:44-46`)**:
   - `.dark` class toggling on `document.documentElement` happens only inside a `useEffect` in `ProfilePage` (`src/app/profile/page.tsx:44-46`). Reloading the app on `/`, `/cases`, `/case`, or `/calendar` ignores `localStorage.getItem('advdiary-theme')` until the user visits `/profile`.
3. **Editing `nextHearingDate` in `EditCaseSheet` Leaves Stale Uncompleted Hearings (`src/components/edit-case-sheet.tsx:99`)**:
   - Updating `nextHearingDate` via `EditCaseSheet` updates only the case document, not existing uncompleted hearings. Later, adding/completing/deleting any hearing triggers `recalcNextHearing`, which overwrites `nextHearingDate` back to the earliest uncompleted hearing in the subcollection.
4. **Calendar Case Cards Missing Full-Width & Left Alignment (`src/app/calendar/page.tsx:105-106`)**:
   - The `<button>` rendering each case on the selected date lacks `w-full text-left`, causing button cards to shrink-wrap to content width and center text inside `<div className="motion-stagger">`.
5. **Calendar Overdue Dot False Positives (`src/app/calendar/page.tsx:76-79`)**:
   - `hasOverdue` checks `cases.some(caseData => caseData.nextHearingDate === key)` without checking `caseData.status !== 'Closed'`, and `CalendarPage` displays `Closed` cases alongside `Active` cases with overdue indicators if they still have past `nextHearingDate` or uncompleted hearings.
6. **Summary Card Misleading Label (`src/components/summary-card.tsx:8,13-14`)**:
   - Displays `total = todayCount + overdueCount` under the label `"Today's hearings"`, mixing overdue and today counts into the headline number.
7. **WhatsApp Link Fails on 10-Digit Domestic Numbers (`src/components/case-card.tsx:39`, `src/app/case/page.tsx:223`)**:
   - Strips non-digits (`replace(/[^0-9]/g, '')`) without prepending India's `91` country code when a 10-digit local number is entered (e.g., `9876543210` -> `https://wa.me/9876543210`, which fails WhatsApp country-code resolution).
8. **FAB Misalignment on Tablet Widths (`src/app/globals.css:110-113`)**:
   - `.app-fab` calculates `right: max(1rem, calc((100vw - 32rem) / 2 + 1rem))`, assuming a `32rem` (`max-w-lg`) centered shell even though `src/app/layout.tsx:40` uses `max-w-[1440px]`. On viewports between `640px` and `1023px`, the FAB shifts inward toward the center instead of staying near the right edge.
9. **Profile Error Layout & Misleading Copy (`src/app/profile/page.tsx:120-121,235,252`)**:
   - Line 252 places `{profileError && <p role="alert">...}` inside the horizontal `flex items-center gap-4` container alongside the avatar and text column instead of below it.
   - Line 235 labels the save photo button `"Uploading…"` and line 120 handles `storage/unauthorized`, even though photos are saved locally to IndexedDB and Firebase Storage is not used.
10. **Duplicate Paragraph in `README.md` (`README.md:29-30`) & Outdated Android TWA Section (`README.md:40-59`)**:
    - Uncommitted edits duplicated the Vercel env paragraph on line 30, and lines 40–59 still document `.\android-twa\build-apk.ps1` even though `android-twa/` was deleted in commit `cafb538`.

### Performance & Scalability Risks
1. **N+1 Firestore `onSnapshot` Listeners (`src/lib/store.tsx:127-146`)**:
   - `DataProvider` opens one `onSnapshot` listener per non-deleted case (`users/{uid}/cases/{caseId}/hearings`). At scale (hundreds of active cases), this creates hundreds of concurrent Firestore listeners and full `hearings` array rebuilds on every update.
2. **Unfiltered `cases` Query (`src/lib/store.tsx:111`)**:
   - Subscribes to all `users/{uid}/cases` including soft-deleted cases (`deletedAt != null`), filtering `!c.deletedAt` only in memory (`line 373`).
3. **Stale React State in `recalcNextHearing` (`src/lib/store.tsx:318-355`)**:
   - Computes `nextHearingDate` from React closure state (`hearings`) in a non-atomic `updateDoc` after the hearing write, risking inconsistency if rapid edits occur.

### Dead Code, Unused Files & Unused Dependencies
- **Unused npm dependencies (`package.json`)**: `react-hook-form`, `@hookform/resolvers`, `zod` (and `shadcn` listed in `dependencies` instead of `devDependencies`).
- **Unused `src/components/ui/` files**: `card.tsx`, `input.tsx`, `label.tsx`, `select.tsx`, `skeleton.tsx`, `tabs.tsx`.
- **Unused helper**: `src/lib/utils.ts` (never imported).
- **Unused `firestore.indexes.json` indexes**: All 3 composite indexes reference legacy fields (`ownerId + status + nextHearingDate`, `memberIds + status + nextHearingDate`, `caseId + date` collection queries) not executed by `store.tsx`.
- **Unused `Case` fields**: `members: Record<string, string>` and `memberIds: string[]` in `src/lib/types.ts:15-16` and `firestore.rules:110-111,129` are forced empty (`{}` and `[]`) because team sharing was removed.
- **Empty leftover directories**: `src/app/api/team/invites/accept`, `src/app/api/team/members/[memberUid]`, `src/app/cases/[id]`, `src/app/team/accept`.
- **Unused template/prototype files**: `preview.html`, `tsc-output.txt` (0 bytes), `public/file.svg`, `public/globe.svg`, `public/next.svg`, `public/vercel.svg`, `public/window.svg`.
- **Placeholder package name**: `"name": "temp_app"` in `package.json:2`.

### Missing Tests
- **No test suite**: Zero unit, component, Firestore rules emulator, or E2E tests exist.

---

## 14. History & Major Design Decisions

Visible from `git log` (13 commits from `2026-10-02` to `2026-11-05`) and uncommitted working tree diffs:

1. **`4d33f25` (2026-10-02) — Initial App Scaffold (`AdvDiary 2.0`)**:
   - Built Next.js 16 + Tailwind v4 + shadcn/Base UI + Serwist PWA + Firestore app with Google Auth (`signInWithPopup`).
   - Originally designed as a **multi-user team app** with `firebase-admin`, top-level `cases/{caseId}` collection, `src/app/team/page.tsx`, dynamic `src/app/cases/[id]/page.tsx`, and `firestore.rules` supporting `members`, `memberIds`, `invites`, `auditLog`, and `inviteLimits`.
2. **`795c274` & `82e4883` & `c5ea23a` (2026-10-02) — PWA Build & Home Header Fixes**:
   - Moved `sw.ts` from `src/app/sw.ts` to `src/sw.ts` and added `turbopack: {}` to fix Vercel builds.
   - Switched desktop/all auth to `signInWithRedirect` for PWA compatibility, and connected `TodayPage` header to dynamic user name/photo.
3. **`9f2415e` (2026-10-23) — Architecture Pivot to Owner-Scoped Static Export**:
   - Removed `firebase-admin`, `src/app/team/page.tsx`, and `src/app/cases/[id]/page.tsx`.
   - Enabled `output: "export"` in `next.config.ts` and `npm run build` with `--webpack` + `serve` static preview.
   - Replaced `/cases/[id]` with query-routed `src/app/case/page.tsx` (`?id=...`) so arbitrary Firestore IDs work on static hosting.
   - Rewrote `firestore.rules` to strictly owner-scoped `users/{uid}/cases/{caseId}/hearings/{hId}` (dropping `isVerified()` email_verified requirement and team sharing permissions, adding `hasOnlyFields` and length/regex validation).
   - Added `EditCaseSheet`, local IndexedDB profile photo storage (`src/lib/profile-photo.ts`), and `android-twa/` Gradle project.
4. **`683852f` (2026-10-23) & `cafb538` (2026-11-05) — Vercel Config & Removal of `android-twa/`**:
   - Added `vercel.json` with security headers; `cafb538` deleted the entire `android-twa/` directory, added desktop sidebar navigation to `BottomNav`, and hardened `.env.example` guidance.
5. **`4756db3` & `56f3fb9` (2026-11-05) — Repo Merge (`Initial commit` + `Add project files`)**:
   - Merged branch history into `trendingshortsltr-cyber/Advwebapp`.
6. **`5d36185`, `6362ce0`, `e6e24b3`, `1d1d4af` (2026-11-05) — Mobile Google Redirect Auth & Vercel Routing Fixes**:
   - Added `shouldUseGoogleRedirect()` (redirect on mobile/iPadOS, popup on desktop), dynamic `authDomain = window.location.hostname` in `src/lib/firebase.ts`, and `/__/auth/:path*` rewrites in `vercel.json`.
   - Removed explicit `outputDirectory: "out"` override in `vercel.json` (`6362ce0`), added trailing-slash rewrite `/__/auth/:path*/` + `X-Frame-Options: SAMEORIGIN` (`e6e24b3`), and set `trailingSlash: false` in `next.config.ts` (`1d1d4af`) so auth helper routes don't get redirected with trailing slashes.
7. **Uncommitted Working Tree Edits (`git diff`)**:
   - `src/lib/auth.tsx`: Adds `window.location.hostname` to `auth/unauthorized-domain` error messages.
   - `src/lib/firebase.ts`: Minor ternary order cleanup (`getApps().length ? getApp() : initializeApp(firebaseConfig)`).
   - `README.md`: Duplicated Vercel env guidance paragraph (likely accidental paste).

---

## 15. Prioritized Improvements

| Priority | Recommendation | Affected Files | Why It Matters |
| :--- | :--- | :--- | :--- |
| **P0** | **Fix `deleteHearing` vs `ensureInitialHearing` race condition** by wrapping hearing deletion + `nextHearingDate` recalculation in a Firestore `writeBatch`/`runTransaction`, or skipping `ensureInitialHearing` when `caseData.nextHearingDate` is being cleared. | `src/lib/store.tsx:350-356`, `src/app/case/page.tsx:51-67` | Prevents deleted hearings from being silently recreated in Firestore immediately after deletion. |
| **P0** | **Initialize Dark Mode globally in `RootLayout`** (e.g., an inline blocking script in `<head>` or a client theme provider) instead of only in `ProfilePage`. | `src/app/layout.tsx`, `src/app/profile/page.tsx:44-46` | Fixes dark mode resetting to light mode on every page reload outside `/profile`. |
| **P1** | **Make `recalcNextHearing` transactional/authoritative** and reconcile `EditCaseSheet` `nextHearingDate` edits with the `hearings` subcollection. | `src/lib/store.tsx:163-169,286-356`, `src/components/edit-case-sheet.tsx:90-101` | Eliminates stale React closure state bugs and keeps `case.nextHearingDate` consistent with `hearings`. |
| **P1** | **Replace N+1 per-case hearing listeners** with either a `collectionGroup('hearings')` query (with a `ownerId` field on hearings) or on-demand subscription for non-closed cases / detail page. | `src/lib/store.tsx:127-146` | Prevents hundreds of simultaneous Firestore `onSnapshot` listeners as a practice grows. |
| **P1** | **Add `where('deletedAt', '==', null)`** to the `casesCol` Firestore query and add `rel="noopener noreferrer"` to `target="_blank"` WhatsApp links; fix Calendar card button width (`w-full text-left`). | `src/lib/store.tsx:111`, `src/app/case/page.tsx:223`, `src/app/calendar/page.tsx:105` | Reduces Firestore read bandwidth, prevents tabnabbing, and fixes broken Calendar card layout. |
| **P2** | **Add Firestore Rules & UI tests** using `@firebase/rules-unit-testing` + Firebase Emulator (`firebase.json` already defines ports `9099`/`8080`) and Vitest/Playwright for core flows. | `firebase.json`, `firestore.rules`, `package.json` | Currently zero automated verification guards schema rules, auth flows, or hearing recalculation. |
| **P2** | **Clean up dead code, unused packages, and stale docs/indexes**: remove `react-hook-form`, `@hookform/resolvers`, `zod`, unused `src/components/ui/*` primitives, empty `src/app/api`/`cases/[id]`/`team` dirs, duplicate paragraph in `README.md`, and outdated `android-twa` instructions; move `shadcn` to `devDependencies`; rename `"temp_app"`. | `package.json`, `README.md`, `firestore.indexes.json`, `src/components/ui/*`, `src/lib/utils.ts` | Reduces bundle/install bloat and eliminates misleading artifacts for maintainers. |
| **P3** | **Polish UX & security hardening**: normalize 10-digit Indian phone numbers with `91` for `wa.me` links, fix `.app-fab` right offset on tablet viewports, fix `profileError` placement and `"Uploading…"` label in `ProfilePage`, add CSP header in `vercel.json`, and configure Firebase App Check. | `src/components/case-card.tsx`, `src/app/case/page.tsx`, `src/app/globals.css`, `src/app/profile/page.tsx`, `vercel.json` | Improves mobile/tablet polish, WhatsApp reliability, and defense-in-depth security. |

---

## Files Not Read (and Why)

| File Path | Reason Not Read |
| :--- | :--- |
| `.env.local` | Secret hygiene: read only environment variable key names via script (`NEXT_PUBLIC_FIREBASE_*`, `VERCEL_OIDC_TOKEN`) to avoid exposing tokens/keys. |
| `.env.vercel` | Secret hygiene: read only environment variable key names via script (`NEXT_PUBLIC_FIREBASE_*`) to avoid exposing config values. |
| `package-lock.json` | Auto-generated 429 KB npm lockfile; exact installed versions of direct packages were inspected directly from `node_modules/<pkg>/package.json`. |
| `tsconfig.tsbuildinfo` | Auto-generated 288 KB TypeScript incremental build cache (`gitignored`). |
| `public/sw.js` | Auto-generated 43 KB compiled/minified Serwist service worker (`gitignored`); its source `src/sw.ts` was read in full. |
| `public/icons/advdiary-192.png`, `public/icons/advdiary-512.png`, `src/app/favicon.ico` | Binary image/icon assets. |
| `public/file.svg`, `public/globe.svg`, `public/next.svg`, `public/vercel.svg`, `public/window.svg` | Default `create-next-app` static SVG template assets (unreferenced by `src/`). |
