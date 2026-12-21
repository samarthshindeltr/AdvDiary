"use client";

import { useEffect, useState } from "react";
import { addDays, startOfDay } from "date-fns";

// A sleeping phone can skip the timer. Recheck the local date on resume too.
export function useDiaryDay() {
  const [day, setDay] = useState(() => startOfDay(new Date()));
  useEffect(() => {
    let timer: number;
    function check() {
      window.clearTimeout(timer);
      const now = new Date();
      const today = startOfDay(now);
      setDay(previous => +previous === +today ? previous : today);
      timer = window.setTimeout(check, Math.min(60000, +addDays(today, 1) - +now + 50));
    }
    check();
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  return day;
}
