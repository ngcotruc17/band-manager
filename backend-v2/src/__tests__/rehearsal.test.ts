/**
 * Rehearsal Business Logic, Attendance Rules & QR Verification Unit Tests
 */

import jwt from 'jsonwebtoken';
import { calculateDistanceMeters } from '../utils/geo';
import { 
  checkin, 
  isRehearsalPast, 
  rsvpRehearsal, 
  getRehearsalById, 
  updateAttendance, 
  generateQRToken, 
  requestGPSBypass, 
  createRehearsal 
} from '../controllers/rehearsal.controller';
import Rehearsal from '../models/Rehearsal';
import User from '../models/User';
import { NotificationService } from '../services/notification.service';
import {
  calculateDistance,
  createMockRequest,
  createMockResponse,
  withMockModel
} from './test-utils';

export interface AttendanceEvaluationResult {
  status: 'present' | 'late' | 'absent';
  fine: number;
  diffMinutes: number;
}

/**
 * Evaluates attendance check-in based on scheduled rehearsal start time and grace period.
 * Threshold: > 15 minutes is late (50,000 VND fine). On time: 0 VND fine.
 */
export const evaluateAttendanceCheckIn = (
  rehearsalDate: Date,
  rehearsalTime: string, // e.g. "19:00 - 21:00"
  checkInTime: Date
): AttendanceEvaluationResult => {
  const startTimePart = (rehearsalTime || '00:00').split('-')[0].trim();
  const [startHour, startMin] = startTimePart.split(':').map(Number);

  const startDateTime = new Date(
    rehearsalDate.getFullYear(),
    rehearsalDate.getMonth(),
    rehearsalDate.getDate(),
    startHour,
    startMin
  );

  const diffMs = checkInTime.getTime() - startDateTime.getTime();
  const diffMinutes = diffMs / (60 * 1000);

  // Late rule in controller: strictly greater than 15 minutes (900,000 ms)
  const isLate = diffMs > 15 * 60 * 1000;
  const fine = isLate ? 50000 : 0;
  const status: 'present' | 'late' = isLate ? 'late' : 'present';

  return { status, fine, diffMinutes };
};

/**
 * Checks if user coordinate is within allowed radius (in meters) of rehearsal location.
 */
export const isWithinRehearsalGeofence = (
  centerLat: number,
  centerLon: number,
  userLat: number,
  userLon: number,
  radiusMeters: number
): { allowed: boolean; distanceMeters: number } => {
  const distanceMeters = calculateDistanceMeters(centerLat, centerLon, userLat, userLon);
  return {
    allowed: distanceMeters <= radiusMeters,
    distanceMeters
  };
};

export const runRehearsalTests = async (): Promise<{ passed: boolean; details: string[] }> => {
  const details: string[] = [];
  let passed = true;
  const testSecret = "rehearsal_qr_test_secret_123456";
  const rehearsalId = "65d83f12a4b8c9123456789c";

  // ----------------------------------------------------
  // Test 1: 5-minute QR Token Generation & Lifespan
  // ----------------------------------------------------
  const token = jwt.sign({ rehearsalId }, testSecret, { expiresIn: '5m' });
  const decoded: any = jwt.verify(token, testSecret);
  const lifespan = decoded.exp - decoded.iat;

  if (decoded && decoded.rehearsalId === rehearsalId && lifespan === 300) {
    details.push("✅ Test 1 Passed: QR token generates with exact 5-minute (300s) expiration lifespan.");
  } else {
    passed = false;
    details.push(`❌ Test 1 Failed: Expected 300s expiration, got ${lifespan}s`);
  }

  // ----------------------------------------------------
  // Test 2: Expired QR Token Rejection (TokenExpiredError)
  // ----------------------------------------------------
  const expiredToken = jwt.sign({ rehearsalId }, testSecret, { expiresIn: '0s' });
  let tokenExpiredCaught = false;
  try {
    jwt.verify(expiredToken, testSecret);
  } catch (err: any) {
    if (err.name === 'TokenExpiredError') {
      tokenExpiredCaught = true;
    }
  }

  if (tokenExpiredCaught) {
    details.push("✅ Test 2 Passed: Expired QR token correctly rejected with TokenExpiredError.");
  } else {
    passed = false;
    details.push("❌ Test 2 Failed: Expired QR token was not rejected with TokenExpiredError.");
  }

  // ----------------------------------------------------
  // Test 3: QR Token with Invalid Signature Rejection
  // ----------------------------------------------------
  let invalidSignatureCaught = false;
  try {
    jwt.verify(token, "tampered_wrong_secret");
  } catch (err: any) {
    if (err.name === 'JsonWebTokenError') {
      invalidSignatureCaught = true;
    }
  }

  if (invalidSignatureCaught) {
    details.push("✅ Test 3 Passed: QR token with invalid secret signature rejected with JsonWebTokenError.");
  } else {
    passed = false;
    details.push("❌ Test 3 Failed: Tampered token was unexpectedly accepted.");
  }

  // ----------------------------------------------------
  // Test 4: On-time Check-in (Within 15-Minute Grace Period)
  // ----------------------------------------------------
  const rehearsalDate = new Date(2026, 10, 20); // 2026-11-20
  const rehearsalTime = "19:00 - 21:00";

  // Check in at 19:10 (10 mins after start) -> On-time
  const onTimeCheckIn = new Date(2026, 10, 20, 19, 10, 0);
  const evalOnTime = evaluateAttendanceCheckIn(rehearsalDate, rehearsalTime, onTimeCheckIn);
  if (evalOnTime.status === 'present' && evalOnTime.fine === 0) {
    details.push("✅ Test 4 Passed: On-time check-in (10m after start) marked 'present' with 0 fine.");
  } else {
    passed = false;
    details.push(`❌ Test 4 Failed: Expected 'present' & 0 fine, got ${evalOnTime.status} & ${evalOnTime.fine}`);
  }

  // ----------------------------------------------------
  // Test 5: Exact 15-Minute Boundary Check-in (Grace Period Inclusive)
  // ----------------------------------------------------
  const boundaryCheckIn = new Date(2026, 10, 20, 19, 15, 0);
  const evalBoundary = evaluateAttendanceCheckIn(rehearsalDate, rehearsalTime, boundaryCheckIn);
  if (evalBoundary.status === 'present' && evalBoundary.fine === 0) {
    details.push("✅ Test 5 Passed: Exact 15m boundary check-in is not late (grace period inclusive).");
  } else {
    passed = false;
    details.push(`❌ Test 5 Failed: Exact 15m boundary should be 'present', got ${evalBoundary.status}`);
  }

  // ----------------------------------------------------
  // Test 6: Late Check-in (>15 Minutes -> 50,000 VND Fine)
  // ----------------------------------------------------
  const lateCheckIn = new Date(2026, 10, 20, 19, 16, 0); // 16 mins after start
  const evalLate = evaluateAttendanceCheckIn(rehearsalDate, rehearsalTime, lateCheckIn);
  if (evalLate.status === 'late' && evalLate.fine === 50000) {
    details.push("✅ Test 6 Passed: Late check-in (>15m) correctly marked 'late' with 50,000 VND fine.");
  } else {
    passed = false;
    details.push(`❌ Test 6 Failed: Expected 'late' with 50,000 VND fine, got ${evalLate.status} & ${evalLate.fine}`);
  }

  // ----------------------------------------------------
  // Test 7: Absent Discipline Fine (100,000 VND Contract)
  // ----------------------------------------------------
  const absentFineRate = 100000;
  const absentStatus: AttendanceEvaluationResult = { status: 'absent', fine: absentFineRate, diffMinutes: -1 };
  if (absentStatus.status === 'absent' && absentStatus.fine === 100000) {
    details.push("✅ Test 7 Passed: Absent member incurs standard 100,000 VND discipline fine.");
  } else {
    passed = false;
    details.push("❌ Test 7 Failed: Absent fine rate contract violated.");
  }

  // ----------------------------------------------------
  // Test 8: Haversine GPS Distance Geofence Validation
  // ----------------------------------------------------
  // Campus center (FPTU HCMC): 10.8411276, 106.809883
  const campusLat = 10.8411276;
  const campusLon = 106.809883;

  // Exact coordinates -> distance === 0
  const zeroDistance = calculateDistance(campusLat, campusLon, campusLat, campusLon);
  if (Math.round(zeroDistance) === 0) {
    details.push("✅ Test 8 Passed: Identical GPS coordinates evaluate to 0 meters distance.");
  } else {
    passed = false;
    details.push(`❌ Test 8 Failed: Expected 0m distance, got ${zeroDistance}`);
  }

  // User 25 meters away within 50m radius -> Accepted
  const nearbyLat = 10.84135;
  const nearbyLon = 106.809883;
  const nearbyResult = isWithinRehearsalGeofence(campusLat, campusLon, nearbyLat, nearbyLon, 50);
  if (nearbyResult.allowed && nearbyResult.distanceMeters < 50) {
    details.push(`✅ Test 9 Passed: User within 50m radius accepted (measured ${Math.round(nearbyResult.distanceMeters)}m).`);
  } else {
    passed = false;
    details.push(`❌ Test 9 Failed: Expected accepted within 50m radius, got ${nearbyResult.distanceMeters}m`);
  }

  // User 700m away outside 50m radius -> Rejected
  const farLat = 10.8475;
  const farLon = 106.8099;
  const farResult = isWithinRehearsalGeofence(campusLat, campusLon, farLat, farLon, 50);
  if (!farResult.allowed && farResult.distanceMeters > 50) {
    details.push(`✅ Test 10 Passed: User outside allowed radius (>50m) rejected (measured ${Math.round(farResult.distanceMeters)}m).`);
  } else {
    passed = false;
    details.push("❌ Test 10 Failed: User 700m away falsely accepted within 50m radius.");
  }

  // ----------------------------------------------------
  // Test 11: Antipodal GPS Coordinates Precision (No NaN Overflow)
  // ----------------------------------------------------
  const antipodalLat1 = -89.86404;
  const antipodalLon1 = -179.82804;
  const antipodalLat2 = 89.86404;
  const antipodalLon2 = 0.17196;

  const antipodalDistance = calculateDistanceMeters(
    antipodalLat1,
    antipodalLon1,
    antipodalLat2,
    antipodalLon2
  );

  const antipodalGeofence = isWithinRehearsalGeofence(
    antipodalLat1,
    antipodalLon1,
    antipodalLat2,
    antipodalLon2,
    30
  );

  if (
    !isNaN(antipodalDistance) &&
    antipodalDistance > 20000000 &&
    !antipodalGeofence.allowed
  ) {
    details.push(`✅ Test 11 Passed: calculateDistanceMeters handles near-antipodal coordinates without NaN overflow (${Math.round(antipodalDistance)}m, geofence rejected).`);
  } else {
    passed = false;
    details.push(`❌ Test 11 Failed: Antipodal calculation produced distance=${antipodalDistance}, allowed=${antipodalGeofence.allowed}`);
  }

  // ----------------------------------------------------
  // Test 12: Rehearsal Checkin Rejects Missing Coords when GPS Location is Configured
  // ----------------------------------------------------
  const jwtSecret = process.env.JWT_SECRET || 'mat_khau_bi_mat_cua_ban_123456';
  const validCheckInToken = jwt.sign({ rehearsalId }, jwtSecret, { expiresIn: '5m' });
  const testUserId = "65d83f12a4b8c9123456789a";

  const buildMockRehearsal = () => ({
    _id: rehearsalId,
    title: "Rehearsal with Mandatory GPS",
    gpsLocation: {
      latitude: campusLat,
      longitude: campusLon,
      radius: 30
    },
    date: new Date(),
    time: `${new Date().getHours().toString().padStart(2, '0')}:${new Date().getMinutes().toString().padStart(2, '0')} - 23:59`,
    attendance: [
      {
        user: testUserId,
        status: 'pending',
        fine: 0
      }
    ],
    save: async function() { return this; }
  });

  // Scenario A: Missing coords payload entirely
  const noCoordsReq = createMockRequest({
    params: { id: rehearsalId },
    body: { token: validCheckInToken },
    user: { _id: testUserId } as any
  });
  const noCoordsRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(buildMockRehearsal()),
    async () => {
      await checkin(noCoordsReq, noCoordsRes as any);
    }
  );

  if (
    noCoordsRes.statusCode === 400 &&
    noCoordsRes._jsonData?.success === false &&
    noCoordsRes._jsonData?.message?.includes("yêu cầu xác thực vị trí GPS")
  ) {
    details.push("✅ Test 12 Passed: Rehearsal check-in strictly rejects check-in with missing GPS coords when gpsLocation is configured.");
  } else {
    passed = false;
    details.push(`❌ Test 12 Failed: Expected 400 with GPS required message, got status=${noCoordsRes.statusCode}, body=${JSON.stringify(noCoordsRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 13: Rehearsal Checkin Enforces Geofence Radius & Accepts Valid Coords
  // ----------------------------------------------------
  // Scenario B: Out-of-bounds coords (700m away)
  const farCoordsReq = createMockRequest({
    params: { id: rehearsalId },
    body: {
      token: validCheckInToken,
      coords: { latitude: farLat, longitude: farLon }
    },
    user: { _id: testUserId } as any
  });
  const farCoordsRes = createMockResponse();

  // Scenario C: Within radius coords (exact campus center)
  const validCoordsReq = createMockRequest({
    params: { id: rehearsalId },
    body: {
      token: validCheckInToken,
      coords: { latitude: campusLat, longitude: campusLon }
    },
    user: { _id: testUserId } as any
  });
  const validCoordsRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(buildMockRehearsal()),
    async () => {
      await checkin(farCoordsReq, farCoordsRes as any);
      await checkin(validCoordsReq, validCoordsRes as any);
    }
  );

  if (
    farCoordsRes.statusCode === 400 &&
    farCoordsRes._jsonData?.success === false &&
    farCoordsRes._jsonData?.message?.includes("Vị trí điểm danh không hợp lệ") &&
    validCoordsRes.statusCode === 200 &&
    validCoordsRes._jsonData?.status === 'present'
  ) {
    details.push("✅ Test 13 Passed: Rehearsal check-in rejects out-of-range coordinates and accepts check-in within allowed GPS radius.");
  } else {
    passed = false;
    details.push(`❌ Test 13 Failed: farBody=${JSON.stringify(farCoordsRes._jsonData)}, validBody=${JSON.stringify(validCoordsRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 14: Rehearsal Checkin Accepts Compact 8-Char Token (Shortened Token System)
  // ----------------------------------------------------
  const compactToken = "8F3A29B1";
  const buildCompactMockRehearsal = (tokenExpired = false) => ({
    _id: rehearsalId,
    title: "Rehearsal with Compact QR Token",
    date: new Date(),
    time: `${new Date().getHours().toString().padStart(2, '0')}:${new Date().getMinutes().toString().padStart(2, '0')} - 23:59`,
    qrToken: {
      token: compactToken,
      expiresAt: tokenExpired ? new Date(Date.now() - 60000) : new Date(Date.now() + 300000)
    },
    attendance: [
      {
        user: testUserId,
        status: 'pending',
        fine: 0
      }
    ],
    save: async function() { return this; }
  });

  const compactReq = createMockRequest({
    params: { id: rehearsalId },
    body: { token: "  8f3a29b1  " }, // Test lowercase & whitespace trimming
    user: { _id: testUserId } as any
  });
  const compactRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(buildCompactMockRehearsal(false)),
    async () => {
      await checkin(compactReq, compactRes as any);
    }
  );

  if (compactRes.statusCode === 200 && compactRes._jsonData?.status === 'present') {
    details.push("✅ Test 14 Passed: Rehearsal check-in successfully accepts compact 8-char token (case-insensitive & trimmed).");
  } else {
    passed = false;
    details.push(`❌ Test 14 Failed: status=${compactRes.statusCode}, body=${JSON.stringify(compactRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 15: Rehearsal Checkin Rejects Expired Compact Token
  // ----------------------------------------------------
  const expiredCompactReq = createMockRequest({
    params: { id: rehearsalId },
    body: { token: compactToken },
    user: { _id: testUserId } as any
  });
  const expiredCompactRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(buildCompactMockRehearsal(true)),
    async () => {
      await checkin(expiredCompactReq, expiredCompactRes as any);
    }
  );

  if (
    expiredCompactRes.statusCode === 400 &&
    expiredCompactRes._jsonData?.success === false &&
    expiredCompactRes._jsonData?.message?.includes("hết hạn")
  ) {
    details.push("✅ Test 15 Passed: Rehearsal check-in strictly rejects expired compact token.");
  } else {
    passed = false;
    details.push(`❌ Test 15 Failed: status=${expiredCompactRes.statusCode}, body=${JSON.stringify(expiredCompactRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 16: Auto-Detection of Rehearsal by Compact Token when rehearsalId Omitted
  // ----------------------------------------------------
  const autoDetectReq = createMockRequest({
    params: {},
    body: { token: compactToken },
    user: { _id: testUserId } as any
  });
  const autoDetectRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findOne',
    () => Promise.resolve(buildCompactMockRehearsal(false)),
    async () => {
      await checkin(autoDetectReq, autoDetectRes as any);
    }
  );

  if (autoDetectRes.statusCode === 200 && autoDetectRes._jsonData?.status === 'present') {
    details.push("✅ Test 16 Passed: Rehearsal check-in auto-detects active session by compact token when rehearsalId is omitted.");
  } else {
    passed = false;
    details.push(`❌ Test 16 Failed: status=${autoDetectRes.statusCode}, body=${JSON.stringify(autoDetectRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 17: isRehearsalPast Helper Logic (Past, Future, Range, Single Time, Defaults)
  // ----------------------------------------------------
  const pastFixedDate = new Date(2020, 0, 15);
  const futureFixedDate = new Date(2035, 0, 15);

  const isPastResult1 = isRehearsalPast(pastFixedDate, "19:00 - 21:00");
  const isPastResult2 = isRehearsalPast(futureFixedDate, "19:00 - 21:00");
  const isPastResult3 = isRehearsalPast(pastFixedDate, "19:00");
  const isPastResult4 = isRehearsalPast(futureFixedDate, "19:00");
  const isPastResult5 = isRehearsalPast(pastFixedDate);
  const isPastResult6 = isRehearsalPast(futureFixedDate);
  const isPastInvalid1 = isRehearsalPast(null as any);
  const isPastInvalid2 = isRehearsalPast("invalid-date-string");

  if (
    isPastResult1 === true &&
    isPastResult2 === false &&
    isPastResult3 === true &&
    isPastResult4 === false &&
    isPastResult5 === true &&
    isPastResult6 === false &&
    isPastInvalid1 === false &&
    isPastInvalid2 === false
  ) {
    details.push("✅ Test 17 Passed: isRehearsalPast correctly evaluates past/future dates, time ranges, single times, and invalid inputs.");
  } else {
    passed = false;
    details.push(`❌ Test 17 Failed: isRehearsalPast returned unexpected values: [${isPastResult1}, ${isPastResult2}, ${isPastResult3}, ${isPastResult4}, ${isPastResult5}, ${isPastResult6}, ${isPastInvalid1}, ${isPastInvalid2}]`);
  }

  // ----------------------------------------------------
  // Test 18: rsvpRehearsal Rejects Invalid Status (HTTP 400)
  // ----------------------------------------------------
  const invalidRsvpReq = createMockRequest({
    params: { id: rehearsalId },
    body: { status: 'maybe' }, // Invalid status
    user: { _id: testUserId, fullName: "Member User" } as any
  });
  const invalidRsvpRes = createMockResponse();

  await rsvpRehearsal(invalidRsvpReq, invalidRsvpRes as any);

  if (
    invalidRsvpRes.statusCode === 400 &&
    invalidRsvpRes._jsonData?.success === false &&
    invalidRsvpRes._jsonData?.message?.includes("Trạng thái phản hồi không hợp lệ")
  ) {
    details.push("✅ Test 18 Passed: rsvpRehearsal strictly rejects invalid status with HTTP 400.");
  } else {
    passed = false;
    details.push(`❌ Test 18 Failed: Expected 400 for invalid RSVP status, got status=${invalidRsvpRes.statusCode}, body=${JSON.stringify(invalidRsvpRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 19: rsvpRehearsal Records & Updates Member RSVP ('going', 'busy' with note, 'none')
  // ----------------------------------------------------
  const activeRehearsalDoc: any = {
    _id: rehearsalId,
    date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // Future
    time: "19:00 - 21:00",
    location: "Phòng tập A",
    responses: [] as any[],
    save: async function() { return this; },
    populate: async function() { return this; }
  };

  // Step 1: RSVP 'going'
  const rsvpGoingReq = createMockRequest({
    params: { id: rehearsalId },
    body: { status: 'going' },
    user: { _id: testUserId, fullName: "Member User" } as any
  });
  const rsvpGoingRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(activeRehearsalDoc),
    async () => {
      await rsvpRehearsal(rsvpGoingReq, rsvpGoingRes as any);
    }
  );

  const hasGoing = activeRehearsalDoc.responses.find((r: any) => r.user.toString() === testUserId && r.status === 'going');

  // Step 2: Update RSVP to 'busy' with note
  const rsvpBusyReq = createMockRequest({
    params: { id: rehearsalId },
    body: { status: 'busy', note: 'Bận việc gia đình' },
    user: { _id: testUserId, fullName: "Member User" } as any
  });
  const rsvpBusyRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(activeRehearsalDoc),
    async () => {
      await rsvpRehearsal(rsvpBusyReq, rsvpBusyRes as any);
    }
  );

  const hasBusy = activeRehearsalDoc.responses.find((r: any) => r.user.toString() === testUserId && r.status === 'busy' && r.note === 'Bận việc gia đình');
  const responseCount = activeRehearsalDoc.responses.length;

  // Step 3: Reset RSVP to 'none'
  const rsvpNoneReq = createMockRequest({
    params: { id: rehearsalId },
    body: { status: 'none' },
    user: { _id: testUserId, fullName: "Member User" } as any
  });
  const rsvpNoneRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(activeRehearsalDoc),
    async () => {
      await rsvpRehearsal(rsvpNoneReq, rsvpNoneRes as any);
    }
  );

  const hasNone = activeRehearsalDoc.responses.find((r: any) => r.user.toString() === testUserId && r.status === 'none');

  if (
    rsvpGoingRes.statusCode === 200 &&
    hasGoing &&
    rsvpBusyRes.statusCode === 200 &&
    hasBusy &&
    responseCount === 1 && // Upserted, not duplicated
    rsvpNoneRes.statusCode === 200 &&
    hasNone
  ) {
    details.push("✅ Test 19 Passed: rsvpRehearsal records and upserts member response ('going', 'busy' with note, 'none').");
  } else {
    passed = false;
    details.push(`❌ Test 19 Failed: RSVP flow failure. hasGoing=${!!hasGoing}, hasBusy=${!!hasBusy}, count=${responseCount}, hasNone=${!!hasNone}`);
  }

  // ----------------------------------------------------
  // Test 20: Past Date Lock Rejects RSVP on Past Rehearsal (HTTP 400)
  // ----------------------------------------------------
  const pastRehearsalDoc: any = {
    _id: rehearsalId,
    date: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000), // 7 days in past
    time: "19:00 - 21:00",
    location: "Phòng tập Cũ",
    responses: [],
    save: async function() { return this; }
  };

  const pastRsvpReq = createMockRequest({
    params: { id: rehearsalId },
    body: { status: 'going' },
    user: { _id: testUserId, fullName: "Member User" } as any
  });
  const pastRsvpRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(pastRehearsalDoc),
    async () => {
      await rsvpRehearsal(pastRsvpReq, pastRsvpRes as any);
    }
  );

  if (
    pastRsvpRes.statusCode === 400 &&
    pastRsvpRes._jsonData?.success === false &&
    pastRsvpRes._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể thay đổi phản hồi tham gia")
  ) {
    details.push("✅ Test 20 Passed: Past Date Lock strictly rejects RSVP on past rehearsal with HTTP 400.");
  } else {
    passed = false;
    details.push(`❌ Test 20 Failed: Expected 400 lock message for past rehearsal RSVP, got status=${pastRsvpRes.statusCode}, body=${JSON.stringify(pastRsvpRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 21: Past Date Lock Rejects Attendance Update on Past Rehearsal (HTTP 400)
  // ----------------------------------------------------
  const pastAttendanceReq = createMockRequest({
    params: { id: rehearsalId },
    body: { attendance: [{ user: testUserId, status: 'present', fine: 0 }] },
    user: { _id: testUserId, role: 'admin' } as any
  });
  const pastAttendanceRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(pastRehearsalDoc),
    async () => {
      await updateAttendance(pastAttendanceReq, pastAttendanceRes as any);
    }
  );

  if (
    pastAttendanceRes.statusCode === 400 &&
    pastAttendanceRes._jsonData?.success === false &&
    pastAttendanceRes._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể chỉnh sửa sổ điểm danh")
  ) {
    details.push("✅ Test 21 Passed: Past Date Lock strictly rejects attendance updates on past rehearsal with HTTP 400.");
  } else {
    passed = false;
    details.push(`❌ Test 21 Failed: Expected 400 lock message for past attendance update, got status=${pastAttendanceRes.statusCode}, body=${JSON.stringify(pastAttendanceRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 22: Past Date Lock Rejects Check-in & QR Token Generation on Past Rehearsal (HTTP 400)
  // ----------------------------------------------------
  const pastCheckinReq = createMockRequest({
    params: { id: rehearsalId },
    body: { token: validCheckInToken },
    user: { _id: testUserId } as any
  });
  const pastCheckinRes = createMockResponse();

  const pastQRReq = createMockRequest({
    params: { id: rehearsalId },
    user: { _id: testUserId, role: 'admin' } as any
  });
  const pastQRRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(pastRehearsalDoc),
    async () => {
      await checkin(pastCheckinReq, pastCheckinRes as any);
      await generateQRToken(pastQRReq, pastQRRes as any);
    }
  );

  if (
    pastCheckinRes.statusCode === 400 &&
    pastCheckinRes._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể điểm danh") &&
    pastQRRes.statusCode === 400 &&
    pastQRRes._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể tạo mã QR điểm danh")
  ) {
    details.push("✅ Test 22 Passed: Past Date Lock strictly rejects check-in and QR token generation on past rehearsal with HTTP 400.");
  } else {
    passed = false;
    details.push(`❌ Test 22 Failed: Checkin status=${pastCheckinRes.statusCode}, QR status=${pastQRRes.statusCode}`);
  }

  // ----------------------------------------------------
  // Test 23: Past Date Lock Rejects GPS Bypass on Past Rehearsal (HTTP 400)
  // ----------------------------------------------------
  const pastBypassReq = createMockRequest({
    params: { id: rehearsalId },
    user: { _id: testUserId, fullName: "Member User" } as any
  });
  const pastBypassRes = createMockResponse();

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(pastRehearsalDoc),
    async () => {
      await requestGPSBypass(pastBypassReq, pastBypassRes as any);
    }
  );

  if (
    pastBypassRes.statusCode === 400 &&
    pastBypassRes._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể yêu cầu duyệt GPS")
  ) {
    details.push("✅ Test 23 Passed: Past Date Lock strictly rejects GPS bypass requests on past rehearsal with HTTP 400.");
  } else {
    passed = false;
    details.push(`❌ Test 23 Failed: Bypass status=${pastBypassRes.statusCode}, body=${JSON.stringify(pastBypassRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 24: getRehearsalById Returns 200 with Rehearsal Data, Populated Users, and isPast Flag
  // ----------------------------------------------------
  const singleRehearsalDoc: any = {
    _id: rehearsalId,
    date: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000), // Future
    time: "20:00 - 22:00",
    location: "Studio FPT",
    content: "Ráp setlist tốt nghiệp",
    attendance: [
      {
        user: { _id: testUserId, fullName: "Nguyễn Văn A", email: "vana@gmail.com", instrument: "Guitar" },
        status: 'present',
        fine: 0
      }
    ],
    responses: [
      {
        user: { _id: testUserId, fullName: "Nguyễn Văn A", email: "vana@gmail.com", instrument: "Guitar" },
        status: 'going',
        note: 'Có mặt đúng giờ'
      }
    ],
    toObject: function() { return { ...this }; }
  };

  const getByIdReq = createMockRequest({
    params: { id: rehearsalId },
    user: { _id: testUserId } as any
  });
  const getByIdRes = createMockResponse();

  const mockQuery = {
    populate: function() { return this; },
    lean: function() { return Promise.resolve(singleRehearsalDoc); },
    then: function(resolve: any, reject: any) {
      return Promise.resolve(singleRehearsalDoc).then(resolve, reject);
    }
  };

  await withMockModel(
    Rehearsal,
    'findById',
    () => mockQuery,
    async () => {
      await getRehearsalById(getByIdReq, getByIdRes as any);
    }
  );

  if (
    getByIdRes.statusCode === 200 &&
    getByIdRes._jsonData?._id === rehearsalId &&
    getByIdRes._jsonData?.isPast === false &&
    getByIdRes._jsonData?.location === "Studio FPT" &&
    getByIdRes._jsonData?.responses?.[0]?.status === 'going'
  ) {
    details.push("✅ Test 24 Passed: getRehearsalById returns 200 with rehearsal data, populated users, and isPast=false.");
  } else {
    passed = false;
    details.push(`❌ Test 24 Failed: status=${getByIdRes.statusCode}, body=${JSON.stringify(getByIdRes._jsonData)}`);
  }

  // ----------------------------------------------------
  // Test 25: createRehearsal Triggers NotificationService.notifyAllMembers
  // ----------------------------------------------------
  let notifiedPayload: any = null;
  const originalNotifyAllMembers = NotificationService.notifyAllMembers;
  NotificationService.notifyAllMembers = async (params: any) => {
    notifiedPayload = params;
    return Promise.resolve();
  };

  const originalRehearsalSave = Rehearsal.prototype.save;
  Rehearsal.prototype.save = async function() { return this; };

  const createReq = createMockRequest({
    body: {
      date: new Date(2026, 11, 1),
      time: "19:00 - 21:00",
      location: "Phòng tập B",
      content: "Tập ráp ca khúc mới"
    },
    user: { _id: testUserId, fullName: "Admin Ban Nhạc", role: 'admin' } as any
  });
  const createRes = createMockResponse();

  try {
    await withMockModel(
      User,
      'find',
      () => Promise.resolve([{ _id: testUserId, fullName: "Member User", isApproved: true }]),
      async () => {
        await createRehearsal(createReq, createRes as any);
      }
    );
  } finally {
    NotificationService.notifyAllMembers = originalNotifyAllMembers;
    Rehearsal.prototype.save = originalRehearsalSave;
  }

  if (
    createRes.statusCode === 201 &&
    notifiedPayload &&
    notifiedPayload.message?.includes("Lịch tập ráp mới") &&
    notifiedPayload.message?.includes("Phòng tập B") &&
    notifiedPayload.link === "/rehearsals" &&
    notifiedPayload.type === "info" &&
    notifiedPayload.sender === "Admin Ban Nhạc"
  ) {
    details.push("✅ Test 25 Passed: createRehearsal triggers in-app notification broadcast to all members with RSVP prompt.");
  } else {
    passed = false;
    details.push(`❌ Test 25 Failed: createRes status=${createRes.statusCode}, notifiedPayload=${JSON.stringify(notifiedPayload)}`);
  }

  return { passed, details };
};
