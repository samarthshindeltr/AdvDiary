"use client";

import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useStore } from '@/lib/store';
import { useUnsavedNavigation } from '@/components/unsaved-navigation';
import { NotificationBell } from '@/components/notification-bell';
import { Home, Clock, Folder, Calendar, IndianRupee, Plus, FilePlus2 } from 'lucide-react';
import { AppLogo } from '@/components/app-logo';

const allItems = [
  { path: '/', label: 'Home', icon: Home },
  { path: '/today', label: 'Today', icon: Clock },
  { path: '/cases', label: 'Cases', icon: Folder },
  { path: '/calendar', label: 'Calendar', icon: Calendar },
  { path: '/fees', label: 'Fees', icon: IndianRupee },
];

export function BottomNav() {
  const pathname = usePathname();
  const router = useRouter();
  const { workspaceRole } = useStore();
  const { requestNavigation, handleLinkClick } = useUnsavedNavigation();
  const items = workspaceRole === 'junior'
    ? allItems.filter((item) => item.path !== '/fees')
    : allItems;

  const isActive = (path: string) => {
    if (path === '/') return pathname === '/';
    if (path === '/cases') return pathname.startsWith('/cases') || pathname.startsWith('/case');
    return pathname.startsWith(path);
  };

  const isNewCaseActive = pathname.startsWith('/new-case');

  return (
    <>
      {/* Mobile / Tablet Sticky Top Bar with Floating New Case button */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-card/95 px-4 backdrop-blur-md lg:hidden">
        <Link href="/" onClick={(e) => handleLinkClick(e, '/')} className="flex items-center gap-2.5" aria-label="AdvDiary home">
          <span className="flex size-8 items-center justify-center overflow-hidden rounded-xl border border-border/70 bg-white p-0.5 shadow-sm">
            <AppLogo className="size-full rounded-lg" />
          </span>
          <span className="text-base font-bold tracking-tight text-foreground">AdvDiary</span>
        </Link>

        <div className="flex items-center gap-2">
          <NotificationBell placement="mobile" />
          <Link
            href="/new-case"
            onClick={(e) => handleLinkClick(e, '/new-case')}
            aria-label="New Case"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-navy-900 dark:bg-navy-600 px-3.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-navy-800 dark:hover:bg-navy-700 active:scale-[0.98]"
          >
            <Plus className="size-3.5" strokeWidth={2.5} />
            <span>New Case</span>
          </Link>
        </div>
      </header>

      {/* Desktop Sidebar — 5 Primary Links + Dedicated New Case Shortcut Tab */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-border bg-card/95 backdrop-blur-md px-5 py-6 lg:flex">
        <div className="mb-9 flex items-center justify-between gap-2">
          <Link href="/" onClick={(e) => handleLinkClick(e, '/')} className="group flex min-w-0 items-center gap-3 rounded-xl px-2 py-1 transition-colors hover:bg-muted/60" aria-label="AdvDiary home">
            <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border/70 bg-white p-0.5 shadow-sm transition-transform duration-200 group-hover:scale-105">
              <AppLogo className="size-full rounded-xl" />
            </span>
            <span className="min-w-0">
              <span className="block text-lg font-bold tracking-tight text-foreground">AdvDiary</span>
              <span className="block text-[11px] font-medium text-muted-foreground truncate">Legal Practice Suite</span>
            </span>
          </Link>
          <NotificationBell placement="sidebar" />
        </div>

        <div className="mb-3 px-3 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">
          Navigation
        </div>
        <nav aria-label="Main navigation" className="flex flex-col gap-1.5">
          {items.map(item => {
            const active = isActive(item.path);
            return (
              <Link
                key={item.path}
                href={item.path}
                onClick={(e) => handleLinkClick(e, item.path)}
                aria-current={active ? 'page' : undefined}
                className={`nav-link group flex min-h-11 items-center gap-3 rounded-xl px-3.5 text-sm ${
                  active
                    ? 'bg-navy-900 text-white shadow-sm dark:bg-navy-600 dark:text-white'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <item.icon
                  className={`size-[18px] shrink-0 transition-transform duration-200 ${
                    active ? '' : 'group-hover:scale-110'
                  }`}
                  strokeWidth={1.85}
                />
                <span className={active ? 'font-semibold' : 'font-medium'}>{item.label}</span>
              </Link>
            );
          })}

          <div className="my-2 border-t border-border/70" />

          <Link
            href="/new-case"
            onClick={(e) => handleLinkClick(e, '/new-case')}
            aria-current={isNewCaseActive ? 'page' : undefined}
            className={`nav-link group flex min-h-11 items-center gap-3 rounded-xl px-3.5 text-sm ${
              isNewCaseActive
                ? 'bg-navy-900 text-white shadow-sm dark:bg-navy-600 dark:text-white'
                : 'text-muted-foreground hover:bg-muted hover:text-foreground'
            }`}
          >
            <FilePlus2
              className={`size-[18px] shrink-0 transition-transform duration-200 ${
                isNewCaseActive ? '' : 'group-hover:scale-110'
              }`}
              strokeWidth={1.85}
            />
            <span className={isNewCaseActive ? 'font-semibold' : 'font-medium'}>New Case</span>
          </Link>
        </nav>

        <div className="mt-auto rounded-2xl border border-border bg-background p-4">
          <div className="mb-2 flex size-9 items-center justify-center overflow-hidden rounded-xl border border-border/70 bg-white p-0.5 shadow-sm">
            <AppLogo className="size-full rounded-lg" />
          </div>
          <p className="text-sm font-semibold text-foreground">Your practice, in order.</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Manage cases, hearings, calendar, and client fees in one place.
          </p>
        </div>
      </aside>

      {/* Mobile Bottom Navigation — Strictly 5 Primary Buttons */}
      <nav aria-label="Main navigation" className="fixed bottom-0 left-0 right-0 z-40 border-t border-border bg-card shadow-[0_-4px_16px_rgba(15,23,42,0.08)] dark:shadow-[0_-4px_20px_rgba(0,0,0,0.45)] pb-safe lg:hidden">
        <div className="mx-auto flex max-w-lg items-center justify-around gap-1 px-2 pt-1.5 pb-1">
          {items.map(item => {
            const active = isActive(item.path);
            return (
              <button
                key={item.path}
                onClick={() => requestNavigation(() => router.push(item.path))}
                aria-current={active ? 'page' : undefined}
                className={`nav-link flex min-h-12 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 ${
                  active ? 'bg-navy-900/10 dark:bg-navy-600/25' : ''
                }`}
              >
                <item.icon
                  className={`size-[21px] transition-transform duration-200 ${
                    active ? 'scale-105 text-navy-900 dark:text-sky-400' : 'text-muted-foreground'
                  }`}
                  strokeWidth={1.8}
                />
                <span className={`text-[11px] leading-tight ${active ? 'font-semibold text-navy-900 dark:text-sky-400' : 'font-medium text-muted-foreground'}`}>
                  {item.label}
                </span>
                {active && <div className="nav-indicator h-[3px] w-4 rounded-full bg-navy-900 dark:bg-sky-400" />}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}
