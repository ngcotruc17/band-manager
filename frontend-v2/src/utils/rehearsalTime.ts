const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

function getVietnamDateParts(d: Date): { year: number; month: number; day: number } {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  return {
    year: vn.getUTCFullYear(),
    month: vn.getUTCMonth(),
    day: vn.getUTCDate()
  };
}

function buildVietnamTimestamp(year: number, month: number, day: number, hour: number, min: number): number {
  return Date.UTC(year, month, day, hour, min, 0, 0) - VN_OFFSET_MS;
}

/**
 * Pure helper function to determine if a rehearsal date/time is in the past.
 * Evaluates in Asia/Ho_Chi_Minh (UTC+7) and mirrors backend `isRehearsalPast` overnight/23:00 logic.
 */
export function isRehearsalPastClient(rehearsalDate: string, rehearsalTime?: string): boolean {
  if (!rehearsalDate) return false;
  const d = new Date(rehearsalDate);
  if (isNaN(d.getTime())) return false;

  const timeStr = typeof rehearsalTime === "string" ? rehearsalTime.trim() : String(rehearsalTime || "").trim();
  let endHour = 23;
  let endMin = 59;
  let dayOffset = 0;

  if (timeStr.includes("-")) {
    const parts = timeStr.split("-");
    const [startH] = parts[0].trim().split(":").map(Number);
    const [h, m] = parts[1].trim().split(":").map(Number);
    if (!isNaN(h) && !isNaN(m)) {
      endHour = h;
      endMin = m;
      if (!isNaN(startH) && (endHour < startH || (endHour === 0 && endMin === 0))) {
        dayOffset = 1;
      }
    }
  } else if (timeStr.includes(":")) {
    const [h, m] = timeStr.split(":").map(Number);
    if (!isNaN(h) && !isNaN(m)) {
      const calculatedEnd = h + 2;
      endHour = calculatedEnd % 24;
      endMin = m;
      if (calculatedEnd >= 24) {
        dayOffset = 1;
      }
    }
  }

  const { year, month, day } = getVietnamDateParts(d);
  const endTimestamp = buildVietnamTimestamp(year, month, day, endHour, endMin) + dayOffset * 24 * 60 * 60 * 1000;

  return Date.now() > endTimestamp;
}

/**
 * Helper to determine session status: 'past' | 'in_progress' | 'upcoming'
 */
export function getSessionStatus(
  dateStr: string,
  timeStr?: string,
  backendIsPast?: boolean
): "past" | "in_progress" | "upcoming" {
  if (backendIsPast || isRehearsalPastClient(dateStr, timeStr)) {
    return "past";
  }

  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return "upcoming";

  const now = new Date();
  const sessionParts = getVietnamDateParts(d);
  const nowParts = getVietnamDateParts(now);
  const isSameDay =
    sessionParts.year === nowParts.year &&
    sessionParts.month === nowParts.month &&
    sessionParts.day === nowParts.day;

  if (isSameDay && timeStr) {
    const trimmed = timeStr.trim();
    let startH = 0;
    let startM = 0;
    let endH = 23;
    let endM = 59;
    let dayOffset = 0;

    if (trimmed.includes("-")) {
      const parts = trimmed.split("-");
      const [sh, sm] = parts[0].trim().split(":").map(Number);
      const [eh, em] = parts[1].trim().split(":").map(Number);
      if (!isNaN(sh) && !isNaN(sm)) {
        startH = sh;
        startM = sm;
      }
      if (!isNaN(eh) && !isNaN(em)) {
        endH = eh;
        endM = em;
        if (!isNaN(sh) && (endH < sh || (endH === 0 && endM === 0))) {
          dayOffset = 1;
        }
      }
    } else if (trimmed.includes(":")) {
      const [sh, sm] = trimmed.split(":").map(Number);
      if (!isNaN(sh) && !isNaN(sm)) {
        startH = sh;
        startM = sm;
        const calculatedEnd = sh + 2;
        endH = calculatedEnd % 24;
        endM = sm;
        if (calculatedEnd >= 24) {
          dayOffset = 1;
        }
      }
    }

    const startTs = buildVietnamTimestamp(sessionParts.year, sessionParts.month, sessionParts.day, startH, startM);
    const endTs =
      buildVietnamTimestamp(sessionParts.year, sessionParts.month, sessionParts.day, endH, endM) +
      dayOffset * 24 * 60 * 60 * 1000;
    const nowTs = now.getTime();

    if (nowTs >= startTs && nowTs <= endTs) {
      return "in_progress";
    }
  }

  return "upcoming";
}
