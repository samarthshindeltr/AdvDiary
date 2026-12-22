"use client";

import { useStore } from "./store";
import { displayDiaryCount } from "./diary-status";

export function useDiaryDisplay() {
  const { diaryVerified, isOnline, syncStatus, diaryCheckedAt } = useStore();
  const offline = !isOnline || syncStatus === "offline";
  const saved = Number.isFinite(Date.parse(diaryCheckedAt));
  return {
    offline,
    count: (value: number) => displayDiaryCount(value, diaryVerified, offline, saved),
  };
}
