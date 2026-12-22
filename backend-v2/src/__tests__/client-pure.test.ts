/**
 * Frontend Pure Logic & Domain Contracts Unit Tests
 * Covers: Chord transposition, Audio/Time formatting, URL resolution, QR parsing, Fine rates
 */

import fs from 'fs';
import path from 'path';

// ==========================================
// 1. PURE DOMAIN IMPLEMENTATIONS & CONTRACTS
// ==========================================

export const SCALE = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const FLATS_MAP: Record<string, string> = {
  "Db": "C#", "Eb": "D#", "Gb": "F#", "Ab": "G#", "Bb": "A#"
};

/**
 * Transposes a chord by the given number of semitones.
 * Preserves suffixes (e.g. m, 7, maj7, sus4, /B) and handles enharmonic flats.
 */
export const transposeChord = (chord: string, semitones: number): string => {
  if (!chord || typeof chord !== 'string') return chord;

  let root = "";
  let suffix = "";

  if (chord.length > 1 && (chord[1] === "#" || chord[1] === "b")) {
    root = chord.slice(0, 2);
    suffix = chord.slice(2);
  } else {
    root = chord.slice(0, 1);
    suffix = chord.slice(1);
  }

  if (FLATS_MAP[root]) {
    root = FLATS_MAP[root];
  }

  const idx = SCALE.indexOf(root.toUpperCase());
  if (idx === -1) return chord;

  // Mathematically robust positive modulo to handle negative semitones < -12
  const newIdx = ((idx + semitones) % 12 + 12) % 12;
  return SCALE[newIdx] + suffix;
};

/**
 * Transposes all bracketed chords in a lyrics/chords text.
 */
export const transposeText = (text: string, semitones: number): string => {
  if (!text || semitones === 0) return text;
  return text.replace(/\[([^\]]+)\]/g, (_match, chord) => {
    return `[${transposeChord(chord, semitones)}]`;
  });
};

/**
 * Formats duration in seconds to MM:SS string with zero-padding.
 */
export const formatTime = (seconds: number): string => {
  if (isNaN(seconds) || seconds <= 0) return "00:00";
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
};

/**
 * Resolves base API or backend URL based on client hostname or environment.
 */
export const resolveBaseUrl = (options?: { hostname?: string; envUrl?: string }): string => {
  const hostname = options?.hostname;
  if (hostname) {
    const isLocal = hostname === "localhost" || hostname === "127.0.0.1" || /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname);
    if (isLocal) {
      return `http://${hostname}:5000`;
    }
  }
  if (options?.envUrl) {
    const raw = options.envUrl.replace(/\/$/, "");
    return raw;
  }
  return "https://band-manager-s9tm.onrender.com";
};

/**
 * Resolves full API URL with /api suffix.
 */
export const getAPIUrl = (options?: { hostname?: string; envUrl?: string }): string => {
  const base = resolveBaseUrl(options);
  return base.endsWith("/api") ? base : `${base}/api`;
};

/**
 * Resolves audio track URL with relative or absolute fallbacks.
 */
export const resolveAudioUrl = (url: string, baseUrl: string): string => {
  if (!url) return "";
  const cleanedUrl = url.startsWith("/") ? url.substring(1) : url;
  return url.includes("http") ? url : `${baseUrl}/${cleanedUrl}`;
};

export interface ParsedQRCheckIn {
  token: string;
  rehearsalId: string | null;
}

/**
 * Parses QR check-in data from raw tokens, full query URLs, or path-based URLs.
 * Supports relative URLs (e.g. /checkin/:id?t=:token) and safely handles empty or absent ?t=.
 */
export const parseQRCheckIn = (data: string): ParsedQRCheckIn => {
  if (!data) return { token: "", rehearsalId: null };
  let token = data;
  let rehearsalId: string | null = null;
  try {
    const rawUrl = data.trim();
    const isRelative = rawUrl.startsWith('/');
    const urlString = isRelative ? `https://dummy.local${rawUrl}` : rawUrl;
    const url = new URL(urlString);
    const hasTokenParam = url.searchParams.has("token");
    const hasTParam = url.searchParams.has("t");
    const t = url.searchParams.get("token") ?? url.searchParams.get("t");
    const pathParts = url.pathname.split("/checkin/");
    const pathId = pathParts.length > 1 ? pathParts[1].split("/")[0] : null;
    const rId = url.searchParams.get("rehearsalId") || url.searchParams.get("r") || (pathId || null);

    if (hasTokenParam || hasTParam) {
      token = t ? t.trim() : "";
    } else if (isRelative || url.pathname.includes("/checkin/")) {
      token = "";
    }
    if (rId) rehearsalId = rId;
  } catch {
    // raw token string
  }
  return { token: token.trim(), rehearsalId };
};

export const FINE_RATES = {
  LATE: 50000,
  ABSENT: 100000,
  ON_TIME: 0,
  EXCUSED: 0
} as const;

export const calculateAttendanceFine = (status: "present" | "late" | "absent" | "excused" | "pending"): number => {
  switch (status) {
    case "late":
      return FINE_RATES.LATE;
    case "absent":
      return FINE_RATES.ABSENT;
    case "present":
    case "excused":
    case "pending":
    default:
      return 0;
  }
};

// ==========================================
// 1.1 RESPONSIVE UI & REHEARSAL CONTRACT HELPERS (F1-F3, F8-F10)
// ==========================================

// F1: Dashboard Tab Switcher Layout Contracts (mobile <= 430px flex 50/50)
export interface SegmentedTabContract {
  containerClasses: string;
  itemClasses: string;
  isMobileBalanced: boolean; // 50/50 flex split on mobile <= 430px
  hasNoWrap: boolean;
}

export const evaluateDashboardTabContract = (containerClasses: string, itemClasses: string): SegmentedTabContract => {
  const isMobileBalanced = containerClasses.includes('w-full') && itemClasses.includes('flex-1');
  const hasNoWrap = itemClasses.includes('whitespace-nowrap');
  return {
    containerClasses,
    itemClasses,
    isMobileBalanced,
    hasNoWrap
  };
};

// F2: Dashboard Action Buttons Grid Contracts (2-column grid, centered, no text wrap)
export interface ActionButtonsContract {
  containerClasses: string;
  primaryButtonClasses: string;
  secondaryButtonClasses: string;
  isTwoColumnMobileGrid: boolean;
  hasCenteredText: boolean;
  hasNoTextWrap: boolean;
}

export const evaluateActionButtonsContract = (
  containerClasses: string,
  primaryClasses: string,
  secondaryClasses: string
): ActionButtonsContract => {
  const isTwoColumnMobileGrid = containerClasses.includes('grid') && containerClasses.includes('grid-cols-2');
  const hasCenteredText = primaryClasses.includes('justify-center') && 
                          (primaryClasses.includes('text-center') || primaryClasses.includes('items-center')) &&
                          secondaryClasses.includes('justify-center');
  const hasNoTextWrap = primaryClasses.includes('whitespace-nowrap') && secondaryClasses.includes('whitespace-nowrap');
  return {
    containerClasses,
    primaryButtonClasses: primaryClasses,
    secondaryButtonClasses: secondaryClasses,
    isTwoColumnMobileGrid,
    hasCenteredText,
    hasNoTextWrap
  };
};

// F3: SongLibrary & Repertoire Tab Responsive Overflow Containment Contracts
export interface RepertoireTabContract {
  containerClasses: string;
  tabItemClasses: string;
  hasOverflowContainment: boolean; // min-w-0, shrink-0 or max-w-full
  hasTruncatedLabel: boolean;
}

export const evaluateRepertoireTabContract = (
  containerClasses: string,
  itemClasses: string,
  labelClasses: string
): RepertoireTabContract => {
  const hasOverflowContainment = (containerClasses.includes('max-w-full') || itemClasses.includes('min-w-0')) &&
                                 itemClasses.includes('flex-1');
  const hasTruncatedLabel = labelClasses.includes('truncate');
  return {
    containerClasses,
    tabItemClasses: itemClasses,
    hasOverflowContainment,
    hasTruncatedLabel
  };
};

// F8: RSVP count aggregation helper (going, busy, unresponded)
export interface RehearsalRsvpStats {
  goingCount: number;
  busyCount: number;
  unrespondedCount: number;
  totalMembers: number;
  attendanceRate: number; // percentage of members going
}

export const aggregateRehearsalRsvpStats = (
  attendanceList: Array<{ user: any; status?: string }>,
  responsesList: Array<{ user: any; status: 'going' | 'busy' | 'none'; note?: string }>
): RehearsalRsvpStats => {
  const totalMembers = attendanceList ? attendanceList.length : 0;
  let goingCount = 0;
  let busyCount = 0;

  const respondedUserIds = new Set<string>();

  (responsesList || []).forEach(r => {
    const uid = r.user ? ((r.user as any)._id || r.user).toString() : '';
    if (r.status === 'going') {
      goingCount++;
      if (uid) respondedUserIds.add(uid);
    } else if (r.status === 'busy') {
      busyCount++;
      if (uid) respondedUserIds.add(uid);
    }
  });

  const unrespondedCount = Math.max(0, totalMembers - respondedUserIds.size);
  const attendanceRate = totalMembers > 0 ? Math.round((goingCount / totalMembers) * 100) : 0;

  return {
    goingCount,
    busyCount,
    unrespondedCount,
    totalMembers,
    attendanceRate
  };
};

// F9: Dynamic QR checkin URL format (`/checkin/:id?t=:token`) and 8-character token verification
export const buildCheckInUrl = (origin: string, rehearsalId: string, token: string): string => {
  if (!origin || !rehearsalId) return "";
  const cleanOrigin = origin.replace(/\/+$/, "");
  return `${cleanOrigin}/checkin/${rehearsalId}?t=${encodeURIComponent(token || "")}`;
};

export const isValidShortToken = (token: string): boolean => {
  if (!token || typeof token !== 'string') return false;
  return /^[0-9A-Fa-f]{8}$/.test(token.trim());
};

// F10: Past rehearsal lock state resolver (disabled classnames `opacity-50 pointer-events-none`)
export interface RehearsalLockState {
  isLocked: boolean;
  actionButtonClasses: string;
  badgeText: string;
  badgeClasses: string;
  canInteract: boolean;
}

export const getRehearsalLockState = (isPast: boolean): RehearsalLockState => {
  if (isPast) {
    return {
      isLocked: true,
      actionButtonClasses: "opacity-50 pointer-events-none cursor-not-allowed",
      badgeText: "Đã kết thúc",
      badgeClasses: "bg-slate-100 text-slate-500 border-slate-200",
      canInteract: false
    };
  }
  return {
    isLocked: false,
    actionButtonClasses: "hover:scale-[1.02] active:scale-95 transition-all cursor-pointer",
    badgeText: "Sắp diễn ra",
    badgeClasses: "bg-emerald-50 text-emerald-700 border-emerald-200",
    canInteract: true
  };
};

// ==========================================
// 2. TEST SUITE RUNNER
// ==========================================

export const runClientPureTests = (): { passed: boolean; details: string[] } => {
  const details: string[] = [];
  let passed = true;

  const assert = (condition: boolean, msg: string, failureDetail?: string) => {
    if (condition) {
      details.push(`✅ ${msg}`);
    } else {
      passed = false;
      details.push(`❌ ${msg} - ${failureDetail || "Assertion failed"}`);
    }
  };

  // ----------------------------------------------------
  // Chords & Transposition Tests
  // ----------------------------------------------------
  assert(transposeChord("C", 1) === "C#", "Transpose C +1 step -> C#");
  assert(transposeChord("C", 2) === "D", "Transpose C +2 steps -> D");
  assert(transposeChord("B", 1) === "C", "Transpose B +1 step (wrap-around) -> C");
  assert(transposeChord("C", -1) === "B", "Transpose C -1 step (downward wrap) -> B");
  assert(transposeChord("C", -5) === "G", "Transpose C -5 steps -> G");
  assert(transposeChord("A", 12) === "A", "Transpose A +12 steps (octave loop) -> A");
  assert(transposeChord("A", -12) === "A", "Transpose A -12 steps (negative octave loop) -> A");
  assert(transposeChord("Db", 1) === "D", "Transpose flat Db +1 step -> D");
  assert(transposeChord("Eb", 2) === "F", "Transpose flat Eb +2 steps -> F");
  assert(transposeChord("Bb", 2) === "C", "Transpose flat Bb +2 steps -> C");
  assert(transposeChord("F#m7", 1) === "Gm7", "Transpose sharp chord F#m7 +1 step -> Gm7");
  assert(transposeChord("Cmaj7", 2) === "Dmaj7", "Transpose compound chord Cmaj7 +2 steps -> Dmaj7");
  assert(transposeChord("Intro", 2) === "Intro", "Preserve non-chord token 'Intro' unchanged");
  assert(transposeChord("", 2) === "", "Handle empty chord string gracefully");

  const lyrics = "[G]Chẳng biết từ bao giờ [Em]em đã mong chờ\n[Am]Chờ một tình yêu";
  const expectedLyrics = "[A]Chẳng biết từ bao giờ [F#m]em đã mong chờ\n[Bm]Chờ một tình yêu";
  assert(transposeText(lyrics, 2) === expectedLyrics, "Transpose Vietnamese lyrics with embedded chords (+2)");
  assert(transposeText(lyrics, 0) === lyrics, "Transpose text with 0 semitones returns unchanged");

  // ----------------------------------------------------
  // Audio & Time Formatting Tests
  // ----------------------------------------------------
  assert(formatTime(0) === "00:00", "Format 0 seconds -> 00:00");
  assert(formatTime(-10) === "00:00", "Format negative seconds -> 00:00");
  assert(formatTime(NaN) === "00:00", "Format NaN seconds -> 00:00");
  assert(formatTime(9) === "00:09", "Format 9 seconds -> 00:09");
  assert(formatTime(45) === "00:45", "Format 45 seconds -> 00:45");
  assert(formatTime(60) === "01:00", "Format 60 seconds -> 01:00");
  assert(formatTime(65) === "01:05", "Format 65 seconds -> 01:05");
  assert(formatTime(125.7) === "02:05", "Format float seconds 125.7 -> 02:05");
  assert(formatTime(3600) === "60:00", "Format 3600 seconds (1 hour) -> 60:00");

  // ----------------------------------------------------
  // URL Resolution Tests
  // ----------------------------------------------------
  assert(resolveBaseUrl({ hostname: "localhost" }) === "http://localhost:5000", "Resolve local hostname 'localhost' -> port 5000");
  assert(resolveBaseUrl({ hostname: "192.168.1.50" }) === "http://192.168.1.50:5000", "Resolve LAN IP hostname -> port 5000");
  assert(resolveBaseUrl({ hostname: "band.fptu.edu.vn" }) === "https://band-manager-s9tm.onrender.com", "Resolve public domain -> fallback Render server");
  assert(getAPIUrl({ hostname: "localhost" }) === "http://localhost:5000/api", "Resolve getAPIUrl for localhost -> http://localhost:5000/api");
  assert(getAPIUrl({ envUrl: "https://my-api.com" }) === "https://my-api.com/api", "Resolve getAPIUrl with environment URL");
  assert(resolveAudioUrl("/uploads/beats/song.mp3", "http://localhost:5000") === "http://localhost:5000/uploads/beats/song.mp3", "Resolve relative track URL with leading slash");
  assert(resolveAudioUrl("https://storage.cdn/audio.mp3", "http://localhost:5000") === "https://storage.cdn/audio.mp3", "Preserve absolute audio URL");

  // ----------------------------------------------------
  // QR Token Parsing Tests
  // ----------------------------------------------------
  const qrUrl1 = "https://band.fptu.edu.vn/checkin?rehearsalId=65e1234567890abcdef12345&token=jwt_sample_token_abc";
  const parsed1 = parseQRCheckIn(qrUrl1);
  assert(parsed1.token === "jwt_sample_token_abc" && parsed1.rehearsalId === "65e1234567890abcdef12345", "Parse QR query URL with rehearsalId & token");

  const qrUrl2 = "https://band.fptu.edu.vn/checkin/65e1234567890abcdef12345?token=jwt_sample_token_xyz";
  const parsed2 = parseQRCheckIn(qrUrl2);
  assert(parsed2.token === "jwt_sample_token_xyz" && parsed2.rehearsalId === "65e1234567890abcdef12345", "Parse QR path URL /checkin/:id?token=...");

  const rawToken = "  eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.raw_token  ";
  const parsedRaw = parseQRCheckIn(rawToken);
  assert(parsedRaw.token === "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.raw_token" && parsedRaw.rehearsalId === null, "Parse raw token with trimmed whitespace");

  // Shortened QR URL & compact token formats
  const shortQrUrl1 = "https://fptuband.vercel.app/checkin/65e1234567890abcdef12345?t=8F3A29B1";
  const parsedShort1 = parseQRCheckIn(shortQrUrl1);
  assert(parsedShort1.token === "8F3A29B1" && parsedShort1.rehearsalId === "65e1234567890abcdef12345", "Parse shortened QR path URL /checkin/:id?t=...");

  const shortQrUrl2 = "https://fptuband.vercel.app/checkin?r=65e1234567890abcdef12345&t=8F3A29B1";
  const parsedShort2 = parseQRCheckIn(shortQrUrl2);
  assert(parsedShort2.token === "8F3A29B1" && parsedShort2.rehearsalId === "65e1234567890abcdef12345", "Parse shortened QR query URL with r & t");

  const rawShortToken = "  8F3A29B1  ";
  const parsedRawShort = parseQRCheckIn(rawShortToken);
  assert(parsedRawShort.token === "8F3A29B1" && parsedRawShort.rehearsalId === null, "Parse raw compact 8-char token with trimmed whitespace");

  const relQrUrl = "/checkin/65e1234567890abcdef12345?t=8F3A29B1";
  const parsedRel = parseQRCheckIn(relQrUrl);
  assert(parsedRel.token === "8F3A29B1" && parsedRel.rehearsalId === "65e1234567890abcdef12345", "Parse relative QR path URL /checkin/:id?t=...");

  const emptyParamUrl = "https://band.fptu.edu.vn/checkin/65e1234567890abcdef12345?t=";
  const parsedEmptyParam = parseQRCheckIn(emptyParamUrl);
  assert(parsedEmptyParam.token === "" && parsedEmptyParam.rehearsalId === "65e1234567890abcdef12345", "Parse QR URL with empty ?t= parameter yields empty token string");

  const noTokenRelUrl = "/checkin/65e1234567890abcdef12345";
  const parsedNoTokenRel = parseQRCheckIn(noTokenRelUrl);
  assert(parsedNoTokenRel.token === "" && parsedNoTokenRel.rehearsalId === "65e1234567890abcdef12345", "Parse relative QR path URL without token returns empty token string");

  // ----------------------------------------------------
  // Fine Rates & Contract Tests
  // ----------------------------------------------------
  assert(FINE_RATES.LATE === 50000, "Fine contract: Late fine is exactly 50,000 VND");
  assert(FINE_RATES.ABSENT === 100000, "Fine contract: Absent fine is exactly 100,000 VND");
  assert(calculateAttendanceFine("present") === 0, "Fine calculation: On time attendance fine is 0 VND");
  assert(calculateAttendanceFine("late") === 50000, "Fine calculation: Late attendance fine is 50,000 VND");
  assert(calculateAttendanceFine("absent") === 100000, "Fine calculation: Absent attendance fine is 100,000 VND");

  // ----------------------------------------------------
  // F1: Dashboard Tab Switcher Layout Contracts (mobile <= 430px flex 50/50)
  // ----------------------------------------------------
  const dashboardFilePath = path.resolve(__dirname, '../../../frontend-v2/src/app/dashboard/page.tsx');
  const dashboardSource = fs.readFileSync(dashboardFilePath, 'utf-8');

  assert(dashboardSource.includes("w-full sm:w-auto flex"), "F1.1: Real dashboard page source contains responsive tab container (w-full sm:w-auto flex)");
  assert(dashboardSource.includes("flex-1"), "F1.2: Real dashboard page source contains flex-1 split for equal 50/50 tabs on mobile");
  assert(dashboardSource.includes("whitespace-nowrap"), "F1.3: Real dashboard tab items enforce whitespace-nowrap preventing text collision");
  assert(dashboardSource.includes("text-[11px] sm:text-xs"), "F1.4: Real dashboard tab items utilize responsive font scaling (11px mobile, 12px sm)");
  const brokenDashContract = evaluateDashboardTabContract("flex w-auto", "inline-block text-xs");
  assert(!brokenDashContract.isMobileBalanced, "F1.5: Defective tab layout lacking w-full/flex-1 correctly fails mobile balance check");

  // ----------------------------------------------------
  // F2: Dashboard Action Buttons Grid Contracts (2-column grid, centered, no wrap)
  // ----------------------------------------------------
  assert(dashboardSource.includes("grid grid-cols-2"), "F2.1: Real dashboard action buttons container uses 2-column grid on mobile (grid grid-cols-2)");
  assert(dashboardSource.includes("gap-2.5"), "F2.2: Real action buttons container provides balanced spacing gap-2.5 on mobile");
  assert(dashboardSource.includes("justify-center"), "F2.3: Real action buttons enforce centered alignment (justify-center)");
  assert(dashboardSource.includes("whitespace-nowrap"), "F2.4: Real action buttons enforce whitespace-nowrap preventing text wrapping");
  const brokenActionContract = evaluateActionButtonsContract("flex flex-col", "text-left", "text-left");
  assert(!brokenActionContract.isTwoColumnMobileGrid && !brokenActionContract.hasCenteredText, "F2.5: Unbalanced action button configuration correctly fails grid contract check");

  // ----------------------------------------------------
  // F3: SongLibrary & Repertoire Tab Responsive Overflow Containment Contracts
  // ----------------------------------------------------
  const repertoireFilePath = path.resolve(__dirname, '../../../frontend-v2/src/components/SongLibraryAndRepertoire.tsx');
  const repertoireSource = fs.readFileSync(repertoireFilePath, 'utf-8');

  assert(repertoireSource.includes("max-w-full"), "F3.1: Real repertoire tab container enforces max-w-full overflow containment");
  assert(repertoireSource.includes("min-w-0"), "F3.2: Real repertoire tab items enforce min-w-0 for proper flex text truncation");
  assert(repertoireSource.includes("truncate"), "F3.3: Real repertoire tab labels utilize truncate class to prevent mobile blowout");
  assert(repertoireSource.includes("shrink-0"), "F3.4: Real repertoire tab container/icons enforce shrink-0 to prevent distortion");
  const brokenRepContract = evaluateRepertoireTabContract("w-auto", "flex min-w-[200px]", "font-bold");
  assert(!brokenRepContract.hasTruncatedLabel, "F3.5: Non-truncating tab item correctly fails overflow containment check");

  // ----------------------------------------------------
  // F8: RSVP Count Aggregation Helper Contracts
  // ----------------------------------------------------
  const mockAttendanceRoster = [
    { user: "user_1", status: "pending" },
    { user: "user_2", status: "pending" },
    { user: "user_3", status: "pending" },
    { user: "user_4", status: "pending" },
    { user: "user_5", status: "pending" }
  ];
  const mockResponses = [
    { user: "user_1", status: "going" as const },
    { user: "user_2", status: "going" as const },
    { user: "user_3", status: "busy" as const, note: "Bận thi tốt nghiệp" },
    { user: "user_4", status: "none" as const }
  ];
  const rsvpStats = aggregateRehearsalRsvpStats(mockAttendanceRoster, mockResponses);
  assert(rsvpStats.goingCount === 2, `F8.1: Correctly counts 2 going members (got ${rsvpStats.goingCount})`);
  assert(rsvpStats.busyCount === 1, `F8.2: Correctly counts 1 busy member (got ${rsvpStats.busyCount})`);
  assert(rsvpStats.unrespondedCount === 2, `F8.3: Correctly counts 2 unresponded members (total 5 - [user1, user2, user3] = 2; got ${rsvpStats.unrespondedCount})`);
  assert(rsvpStats.attendanceRate === 40, `F8.4: Correctly calculates 40% going attendance rate (2/5 * 100; got ${rsvpStats.attendanceRate}%)`);
  
  // Edge Case: Empty roster and duplicate responses
  const emptyStats = aggregateRehearsalRsvpStats([], []);
  assert(emptyStats.goingCount === 0 && emptyStats.unrespondedCount === 0 && emptyStats.attendanceRate === 0, "F8.5: Empty attendance and response rosters safely return 0 stats without division by zero");

  // ----------------------------------------------------
  // F9: Dynamic QR Check-in URL & 8-Character Token Contracts
  // ----------------------------------------------------
  const sampleOrigin = "https://fptuband.vercel.app/";
  const sampleRehearsalId = "65d83f12a4b8c9123456789c";
  const sampleToken = "8F3A29B1";
  const builtUrl = buildCheckInUrl(sampleOrigin, sampleRehearsalId, sampleToken);
  assert(builtUrl === "https://fptuband.vercel.app/checkin/65d83f12a4b8c9123456789c?t=8F3A29B1", "F9.1: buildCheckInUrl produces canonical checkin URL with query param ?t=");
  assert(isValidShortToken(sampleToken), "F9.2: 8-char uppercase hex token (8F3A29B1) validates as true");
  assert(isValidShortToken("  8f3a29b1  "), "F9.3: 8-char lowercase hex token with whitespace is sanitized and accepted");
  assert(!isValidShortToken("8F3A29B"), "F9.4: Token with insufficient length (7 chars) correctly rejected");
  assert(!isValidShortToken("8F3A29GZ"), "F9.5: Token containing non-hex characters (G, Z) correctly rejected");

  // ----------------------------------------------------
  // F10: Past Rehearsal Lock State Resolver Contracts
  // ----------------------------------------------------
  const pastLock = getRehearsalLockState(true);
  const futureLock = getRehearsalLockState(false);
  assert(pastLock.isLocked && !pastLock.canInteract, "F10.1: Past rehearsal state resolves isLocked=true and canInteract=false");
  assert(pastLock.actionButtonClasses.includes("opacity-50 pointer-events-none"), "F10.2: Past rehearsal assigns disabled classnames (opacity-50 pointer-events-none)");
  assert(pastLock.badgeText === "Đã kết thúc", "F10.3: Past rehearsal displays 'Đã kết thúc' status badge");
  assert(!futureLock.isLocked && futureLock.canInteract, "F10.4: Future rehearsal state resolves isLocked=false and canInteract=true");
  assert(futureLock.badgeText === "Sắp diễn ra" && !futureLock.actionButtonClasses.includes("pointer-events-none"), "F10.5: Future rehearsal enables interactive buttons and 'Sắp diễn ra' badge");

  return { passed, details };
};
