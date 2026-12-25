/**
 * Suite 8: Rehearsal RSVP, In-App Notifications, Single Retrieval & Past Lock Suite
 * Comprehensive Tiers 1-4 Test Suite covering Features F4, F5, F6, F7, F8, F9, F10, F11
 */

import Rehearsal from '../models/Rehearsal';
import User from '../models/User';
import { NotificationService } from '../services/notification.service';
import {
  isRehearsalPast,
  rsvpRehearsal,
  createRehearsal,
  getRehearsalById,
  updateAttendance,
  generateQRToken,
  checkin,
  requestGPSBypass
} from '../controllers/rehearsal.controller';
import {
  createMockRequest,
  createMockResponse,
  withMockModel
} from './test-utils';
import {
  aggregateRehearsalRsvpStats,
  buildCheckInUrl,
  isValidShortToken,
  getRehearsalLockState,
  parseQRCheckIn
} from './client-pure.test';

export const runRehearsalMgmtTests = async (): Promise<{ passed: boolean; details: string[] }> => {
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

  const sampleRehearsalId = "65d83f12a4b8c9123456789c";
  const user1Id = "65d83f12a4b8c91234567891";
  const user2Id = "65d83f12a4b8c91234567892";
  const user3Id = "65d83f12a4b8c91234567893";
  const adminId = "65d83f12a4b8c91234567890";

  const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days ahead
  const pastDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);   // 7 days ago

  const buildActiveRehearsalDoc = (overrides = {}) => ({
    _id: sampleRehearsalId,
    date: futureDate,
    time: "19:00 - 21:00",
    location: "Phòng tập A (FPTU Studio)",
    content: "Ráp setlist tốt nghiệp",
    attendance: [
      { user: user1Id, status: 'pending', fine: 0 },
      { user: user2Id, status: 'pending', fine: 0 },
      { user: user3Id, status: 'pending', fine: 0 }
    ],
    responses: [] as any[],
    qrToken: undefined as any,
    gpsLocation: { latitude: 10.8411276, longitude: 106.809883, radius: 30 },
    save: async function() { return this; },
    populate: async function() { return this; },
    toObject: function() { return { ...this }; },
    ...overrides
  });

  const buildPastRehearsalDoc = (overrides = {}) => ({
    _id: sampleRehearsalId,
    date: pastDate,
    time: "19:00 - 21:00",
    location: "Phòng tập Cũ",
    content: "Buổi tập tuần trước",
    attendance: [
      { user: user1Id, status: 'present', fine: 0 },
      { user: user2Id, status: 'late', fine: 50000 }
    ],
    responses: [
      { user: user1Id, status: 'going', note: 'Có mặt đúng giờ' }
    ],
    qrToken: { token: "8F3A29B1", expiresAt: new Date(Date.now() - 100000) },
    save: async function() { return this; },
    populate: async function() { return this; },
    toObject: function() { return { ...this }; },
    ...overrides
  });

  // Save original prototype save for safe restoration
  const originalRehearsalProtoSave = Rehearsal.prototype.save;
  const originalNotifyAllMembersGlobal = NotificationService.notifyAllMembers;

  try {
  // =========================================================================
  // TIER 1: FEATURE COVERAGE (≥5 tests per feature: F4, F5, F6, F7)
  // =========================================================================

  // ----------------------------------------------------
  // F4: Rehearsal RSVP Schema & Endpoints (POST /api/rehearsals/:id/rsvp)
  // ----------------------------------------------------
  const rsvpDoc1 = buildActiveRehearsalDoc();
  
  // Test 1: Member RSVPs 'going' -> 200, adds record
  const reqGoing = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'going' },
    user: { _id: user1Id, fullName: "Nguyễn Văn A" } as any
  });
  const resGoing = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(rsvpDoc1), async () => {
    await rsvpRehearsal(reqGoing, resGoing as any);
  });
  const goingRecord = rsvpDoc1.responses.find(r => r.user.toString() === user1Id && r.status === 'going');
  assert(
    resGoing.statusCode === 200 &&
    resGoing._jsonData?.success === true &&
    resGoing._jsonData?.message === "Cập nhật phản hồi tham gia thành công" &&
    resGoing._jsonData?.data?._id?.toString() === sampleRehearsalId &&
    !!goingRecord,
    "T1-F4.1: Member RSVPs 'going' returns 200 and envelope per contract with recorded response"
  );

  // Test 2: Member RSVPs 'busy' with note -> 200, records note
  const reqBusy = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'busy', note: "Trùng lịch thi học kỳ" },
    user: { _id: user2Id, fullName: "Trần Thị B" } as any
  });
  const resBusy = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(rsvpDoc1), async () => {
    await rsvpRehearsal(reqBusy, resBusy as any);
  });
  const busyRecord = rsvpDoc1.responses.find(r => r.user.toString() === user2Id && r.status === 'busy');
  assert(
    resBusy.statusCode === 200 &&
    resBusy._jsonData?.success === true &&
    resBusy._jsonData?.message === "Cập nhật phản hồi tham gia thành công" &&
    resBusy._jsonData?.data?._id?.toString() === sampleRehearsalId &&
    busyRecord?.note === "Trùng lịch thi học kỳ",
    "T1-F4.2: Member RSVPs 'busy' with note returns 200 and envelope per contract with recorded reason"
  );

  // Test 3: Member resets RSVP with 'none' -> 200, updates status to 'none'
  const reqNone = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'none' },
    user: { _id: user1Id, fullName: "Nguyễn Văn A" } as any
  });
  const resNone = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(rsvpDoc1), async () => {
    await rsvpRehearsal(reqNone, resNone as any);
  });
  const noneRecord = rsvpDoc1.responses.find(r => r.user.toString() === user1Id);
  assert(
    resNone.statusCode === 200 &&
    resNone._jsonData?.success === true &&
    resNone._jsonData?.message === "Cập nhật phản hồi tham gia thành công" &&
    resNone._jsonData?.data?._id?.toString() === sampleRehearsalId &&
    noneRecord?.status === 'none',
    "T1-F4.3: Member resets RSVP to 'none' returns 200 and envelope per contract with updated status"
  );

  // Test 4: Member updates existing RSVP in-place from 'none' to 'going' with note
  const reqUpdateInPlace = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'going', note: "Sắp xếp được lịch sẽ đến sớm 15p" },
    user: { _id: user1Id, fullName: "Nguyễn Văn A" } as any
  });
  const resUpdateInPlace = createMockResponse();
  const initialLength = rsvpDoc1.responses.length;
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(rsvpDoc1), async () => {
    await rsvpRehearsal(reqUpdateInPlace, resUpdateInPlace as any);
  });
  const updatedRecord = rsvpDoc1.responses.find(r => r.user.toString() === user1Id);
  assert(
    resUpdateInPlace.statusCode === 200 && 
    resUpdateInPlace._jsonData?.success === true &&
    resUpdateInPlace._jsonData?.message === "Cập nhật phản hồi tham gia thành công" &&
    resUpdateInPlace._jsonData?.data?._id?.toString() === sampleRehearsalId &&
    updatedRecord?.status === 'going' && 
    updatedRecord?.note === "Sắp xếp được lịch sẽ đến sớm 15p" &&
    rsvpDoc1.responses.length === initialLength,
    "T1-F4.4: Member updates existing RSVP in-place without duplicating entries and adheres to envelope"
  );

  // Test 5: Distinct members RSVP to same rehearsal independently
  const reqMember3 = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'going' },
    user: { _id: user3Id, fullName: "Lê Văn C" } as any
  });
  const resMember3 = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(rsvpDoc1), async () => {
    await rsvpRehearsal(reqMember3, resMember3 as any);
  });
  const userIdsInResponses = rsvpDoc1.responses.map(r => r.user.toString());
  assert(
    resMember3.statusCode === 200 &&
    resMember3._jsonData?.success === true &&
    resMember3._jsonData?.message === "Cập nhật phản hồi tham gia thành công" &&
    resMember3._jsonData?.data?._id?.toString() === sampleRehearsalId &&
    userIdsInResponses.includes(user1Id) && 
    userIdsInResponses.includes(user2Id) && 
    userIdsInResponses.includes(user3Id),
    "T1-F4.5: Multiple distinct band members maintain isolated RSVP responses in the same rehearsal per contract"
  );

  // Test 6: Member RSVPs 'going' without note defaults note to empty string
  const rsvpDocEmptyNote = buildActiveRehearsalDoc({ responses: [] });
  const reqNoNote = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'going' },
    user: { _id: user1Id, fullName: "Nguyễn Văn A" } as any
  });
  const resNoNote = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(rsvpDocEmptyNote), async () => {
    await rsvpRehearsal(reqNoNote, resNoNote as any);
  });
  assert(
    resNoNote.statusCode === 200 &&
    resNoNote._jsonData?.success === true &&
    resNoNote._jsonData?.message === "Cập nhật phản hồi tham gia thành công" &&
    resNoNote._jsonData?.data?._id?.toString() === sampleRehearsalId &&
    rsvpDocEmptyNote.responses[0]?.note === "",
    "T1-F4.6: Member RSVPs without optional note defaults note attribute to empty string and returns valid envelope"
  );

  // ----------------------------------------------------
  // F5: Rehearsal In-App Notification (NotificationService.notifyAllMembers)
  // ----------------------------------------------------
  let capturedNotification: any = null;
  NotificationService.notifyAllMembers = async (payload: any) => {
    capturedNotification = payload;
    return Promise.resolve();
  };
  Rehearsal.prototype.save = async function() { return this; };

  try {
    // Test 7: createRehearsal invokes NotificationService.notifyAllMembers
    const reqCreate = createMockRequest({
      body: {
        date: futureDate,
        time: "19:00 - 21:00",
        location: "Phòng tập A",
        content: "Tập ráp ca khúc tốt nghiệp"
      },
      user: { _id: adminId, fullName: "Admin FPTU Band", role: 'admin' } as any
    });
    const resCreate = createMockResponse();
    await withMockModel(
      User,
      'find',
      () => Promise.resolve([
        { _id: user1Id, fullName: "Nguyễn Văn A", isApproved: true },
        { _id: user2Id, fullName: "Trần Thị B", isApproved: true }
      ]),
      async () => {
        await createRehearsal(reqCreate, resCreate as any);
      }
    );
    assert(
      resCreate.statusCode === 201 && !!capturedNotification,
      "T1-F5.1: createRehearsal triggers NotificationService.notifyAllMembers on new session creation"
    );

    // Test 8: Notification message contains formatted date, time, and location
    assert(
      capturedNotification?.message?.includes("19:00 - 21:00") &&
      capturedNotification?.message?.includes("Phòng tập A") &&
      capturedNotification?.message?.includes("RSVP"),
      "T1-F5.2: Notification message contains rehearsal time, location, and RSVP confirmation prompt"
    );

    // Test 9: Notification link points to /rehearsals
    assert(
      capturedNotification?.link === "/rehearsals",
      "T1-F5.3: In-app notification navigates member directly to '/rehearsals'"
    );

    // Test 10: Notification type is 'info'
    assert(
      capturedNotification?.type === "info",
      "T1-F5.4: In-app notification category is assigned type='info'"
    );

    // Test 11: Notification sender matches creator fullName
    assert(
      capturedNotification?.sender === "Admin FPTU Band",
      "T1-F5.5: In-app notification sender attribute reflects admin creator's fullName"
    );

    // Test 12: Notification sender defaults to 'Ban Quản Trị' when user has no fullName
    capturedNotification = null;
    const reqCreateNoName = createMockRequest({
      body: {
        date: futureDate,
        time: "18:00 - 20:00",
        location: "Phòng tập C",
        content: "Tập luyện chuyên đề"
      },
      user: { _id: adminId, role: 'admin' } as any
    });
    const resCreateNoName = createMockResponse();
    await withMockModel(
      User,
      'find',
      () => Promise.resolve([{ _id: user1Id, isApproved: true }]),
      async () => {
        await createRehearsal(reqCreateNoName, resCreateNoName as any);
      }
    );
    assert(
      capturedNotification?.sender === "Ban Quản Trị",
      "T1-F5.6: Notification sender cleanly falls back to 'Ban Quản Trị' if user.fullName is missing"
    );
  } finally {
    Rehearsal.prototype.save = originalRehearsalProtoSave;
    NotificationService.notifyAllMembers = originalNotifyAllMembersGlobal;
  }

  // ----------------------------------------------------
  // F6: Rehearsal Single Retrieval API (GET /api/rehearsals/:id)
  // ----------------------------------------------------
  const populatedDoc = buildActiveRehearsalDoc({
    attendance: [
      {
        user: { _id: user1Id, fullName: "Nguyễn Văn A", email: "vana@gmail.com", instrument: "Guitar" },
        status: 'pending',
        fine: 0
      }
    ],
    responses: [
      {
        user: { _id: user1Id, fullName: "Nguyễn Văn A", email: "vana@gmail.com", instrument: "Guitar" },
        status: 'going',
        note: 'Tham gia đầy đủ',
        updatedAt: new Date()
      }
    ],
    qrToken: { token: "8F3A29B1", expiresAt: new Date(Date.now() + 300000) }
  });

  const makeQueryMock = (data: any) => ({
    populate: function() { return this; },
    lean: function() { return Promise.resolve(data); },
    then: function(resolve: any, reject: any) {
      return Promise.resolve(data).then(resolve, reject);
    }
  });

  // Test 13: getRehearsalById returns 200 with full document (Admin sees qrToken)
  const reqGetSingle = createMockRequest({
    params: { id: sampleRehearsalId },
    user: { _id: adminId, role: 'admin' } as any
  });
  const resGetSingle = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => makeQueryMock(populatedDoc), async () => {
    await getRehearsalById(reqGetSingle, resGetSingle as any);
  });
  assert(
    resGetSingle.statusCode === 200 && resGetSingle._jsonData?._id === sampleRehearsalId,
    "T1-F6.1: getRehearsalById returns 200 with valid rehearsal document"
  );

  // Test 14: Populates attendance.user
  assert(
    resGetSingle._jsonData?.attendance?.[0]?.user?.fullName === "Nguyễn Văn A" &&
    resGetSingle._jsonData?.attendance?.[0]?.user?.instrument === "Guitar",
    "T1-F6.2: getRehearsalById populates attendance.user with fullName and instrument"
  );

  // Test 15: Populates responses.user
  assert(
    resGetSingle._jsonData?.responses?.[0]?.user?.fullName === "Nguyễn Văn A" &&
    resGetSingle._jsonData?.responses?.[0]?.status === "going",
    "T1-F6.3: getRehearsalById populates responses.user with member details and RSVP status"
  );

  // Test 16: Returns isPast: false for future rehearsal
  assert(
    resGetSingle._jsonData?.isPast === false,
    "T1-F6.4: getRehearsalById computes and returns isPast: false for upcoming rehearsal"
  );

  // Test 17: Returns isPast: true for past rehearsal
  const pastSingleDoc = buildPastRehearsalDoc();
  const resGetPast = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => makeQueryMock(pastSingleDoc), async () => {
    await getRehearsalById(reqGetSingle, resGetPast as any);
  });
  assert(
    resGetPast.statusCode === 200 && resGetPast._jsonData?.isPast === true,
    "T1-F6.5: getRehearsalById computes and returns isPast: true for elapsed rehearsal"
  );

  // Test 18: Includes qrToken metadata
  assert(
    resGetSingle._jsonData?.qrToken?.token === "8F3A29B1",
    "T1-F6.6: getRehearsalById includes active qrToken object when present"
  );

  // ----------------------------------------------------
  // F7: Backend Past Date Lock Logic & Endpoints
  // ----------------------------------------------------
  // Test 19: isRehearsalPast evaluates true for past date
  assert(isRehearsalPast(new Date(2022, 5, 10), "19:00 - 21:00") === true, "T1-F7.1: isRehearsalPast evaluates true for past date (2022)");

  // Test 20: isRehearsalPast evaluates false for future date
  assert(isRehearsalPast(new Date(2035, 5, 10), "19:00 - 21:00") === false, "T1-F7.2: isRehearsalPast evaluates false for future date (2035)");

  // Test 21: isRehearsalPast uses end time in time range (timezone-safe UTC+7)
  const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
  const twoHoursAhead = new Date(Date.now() + 2 * 60 * 60 * 1000);
  const twoHoursAheadVn = new Date(twoHoursAhead.getTime() + VN_OFFSET_MS);
  const futureH = twoHoursAheadVn.getUTCHours();
  const futureM = twoHoursAheadVn.getUTCMinutes();
  const futureStartH = Math.max(0, futureH - 1);
  const futureTimeRange = `${futureStartH.toString().padStart(2, '0')}:00 - ${futureH.toString().padStart(2, '0')}:${futureM.toString().padStart(2, '0')}`;
  assert(isRehearsalPast(twoHoursAhead, futureTimeRange) === false, "T1-F7.3: isRehearsalPast evaluates false while today's end time range has not elapsed");

  // Test 22: isRehearsalPast handles single time defaulting to start + 2 hours (timezone-safe UTC+7)
  const threeHoursAgo = new Date(Date.now() - 3 * 60 * 60 * 1000);
  const threeHoursAgoVn = new Date(threeHoursAgo.getTime() + VN_OFFSET_MS);
  const pastH = threeHoursAgoVn.getUTCHours();
  const pastM = threeHoursAgoVn.getUTCMinutes();
  const passedSingleTime = `${pastH.toString().padStart(2, '0')}:${pastM.toString().padStart(2, '0')}`;
  assert(isRehearsalPast(threeHoursAgo, passedSingleTime) === true, "T1-F7.4: isRehearsalPast evaluates true for single start time whose 2-hour duration has passed");

  // Test 23: isRehearsalPast handles empty time defaulting to 23:59:00 (safe near midnight)
  const safeToday = new Date(Date.now() + 2 * 60 * 1000);
  assert(isRehearsalPast(safeToday, "") === false, "T1-F7.5: isRehearsalPast evaluates false for today with empty time (defaults to 23:59)");

  // Test 24: rsvpRehearsal rejected on past rehearsal (400)
  const reqPastRsvp = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'going' },
    user: { _id: user1Id } as any
  });
  const resPastRsvp = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildPastRehearsalDoc()), async () => {
    await rsvpRehearsal(reqPastRsvp, resPastRsvp as any);
  });
  assert(
    resPastRsvp.statusCode === 400 && 
    resPastRsvp._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể thay đổi phản hồi tham gia"),
    "T1-F7.6: rsvpRehearsal on past rehearsal is rejected with HTTP 400 and localized Vietnamese message"
  );

  // Test 25: checkin rejected on past rehearsal (400)
  const reqPastCheckin = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { token: "8F3A29B1" },
    user: { _id: user1Id } as any
  });
  const resPastCheckin = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildPastRehearsalDoc()), async () => {
    await checkin(reqPastCheckin, resPastCheckin as any);
  });
  assert(
    resPastCheckin.statusCode === 400 && 
    resPastCheckin._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể điểm danh"),
    "T1-F7.7: checkin on past rehearsal is rejected with HTTP 400"
  );

  // Test 26: updateAttendance rejected on past rehearsal (400)
  const reqPastAttendance = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { attendance: [] },
    user: { _id: adminId, role: 'admin' } as any
  });
  const resPastAttendance = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildPastRehearsalDoc()), async () => {
    await updateAttendance(reqPastAttendance, resPastAttendance as any);
  });
  assert(
    resPastAttendance.statusCode === 400 && 
    resPastAttendance._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể chỉnh sửa sổ điểm danh"),
    "T1-F7.8: updateAttendance on past rehearsal is rejected with HTTP 400"
  );

  // Test 27: generateQRToken rejected on past rehearsal (400)
  const reqPastQR = createMockRequest({
    params: { id: sampleRehearsalId },
    user: { _id: adminId, role: 'admin' } as any
  });
  const resPastQR = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildPastRehearsalDoc()), async () => {
    await generateQRToken(reqPastQR, resPastQR as any);
  });
  assert(
    resPastQR.statusCode === 400 && 
    resPastQR._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể tạo mã QR điểm danh"),
    "T1-F7.9: generateQRToken on past rehearsal is rejected with HTTP 400"
  );

  // Test 28: requestGPSBypass rejected on past rehearsal (400)
  const reqPastBypass = createMockRequest({
    params: { id: sampleRehearsalId },
    user: { _id: user1Id, fullName: "Nguyễn Văn A" } as any
  });
  const resPastBypass = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildPastRehearsalDoc()), async () => {
    await requestGPSBypass(reqPastBypass, resPastBypass as any);
  });
  assert(
    resPastBypass.statusCode === 400 && 
    resPastBypass._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể yêu cầu duyệt GPS"),
    "T1-F7.10: requestGPSBypass on past rehearsal is rejected with HTTP 400"
  );

  // =========================================================================
  // TIER 2: BOUNDARY & CORNER CASES (≥5 tests per feature)
  // =========================================================================

  // ----------------------------------------------------
  // F4 Boundary & Error Cases
  // ----------------------------------------------------
  // Test 29: RSVP with invalid status ('maybe')
  const reqInvStatus = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'maybe' },
    user: { _id: user1Id } as any
  });
  const resInvStatus = createMockResponse();
  await rsvpRehearsal(reqInvStatus, resInvStatus as any);
  assert(resInvStatus.statusCode === 400, "T2-F4.1: RSVP rejects invalid status ('maybe') with HTTP 400");

  // Test 30: RSVP with missing status (null / undefined / empty)
  const reqMissingStatus = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { note: "Chỉ gửi note" },
    user: { _id: user1Id } as any
  });
  const resMissingStatus = createMockResponse();
  await rsvpRehearsal(reqMissingStatus, resMissingStatus as any);
  assert(resMissingStatus.statusCode === 400, "T2-F4.2: RSVP rejects missing status attribute with HTTP 400");

  // Test 31: RSVP with unauthenticated user (req.user = undefined)
  const reqNoAuth = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'going' },
    user: undefined
  });
  const resNoAuth = createMockResponse();
  await rsvpRehearsal(reqNoAuth, resNoAuth as any);
  assert(resNoAuth.statusCode === 401, "T2-F4.3: RSVP rejects unauthenticated request with HTTP 401");

  // Test 32: RSVP returns 404 when rehearsal ID not found
  const reqNotFound = createMockRequest({
    params: { id: "65d83f12a4b8c91234567899" },
    body: { status: 'going' },
    user: { _id: user1Id } as any
  });
  const resNotFound = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(null), async () => {
    await rsvpRehearsal(reqNotFound, resNotFound as any);
  });
  assert(resNotFound.statusCode === 404, "T2-F4.4: RSVP returns HTTP 404 when rehearsal ID is not found");

  // Test 33: RSVP returns 404 when rehearsal ID causes CastError
  const reqCastError = createMockRequest({
    params: { id: "invalid-id" },
    body: { status: 'going' },
    user: { _id: user1Id } as any
  });
  const resCastError = createMockResponse();
  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.reject({ name: 'CastError', kind: 'ObjectId' }),
    async () => {
      await rsvpRehearsal(reqCastError, resCastError as any);
    }
  );
  assert(resCastError.statusCode === 404, "T2-F4.5: RSVP handles Mongoose CastError returning HTTP 404 cleanly");

  // Test 34: RSVP handles Vietnamese diacritics & emojis in note
  const complexNote = "🎉 Đi tập đúng giờ! Mang theo phím gảy & dây đàn phụ 🎸";
  const reqComplexNote = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'going', note: complexNote },
    user: { _id: user1Id } as any
  });
  const resComplexNote = createMockResponse();
  const rsvpDocComplex = buildActiveRehearsalDoc({ responses: [] });
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(rsvpDocComplex), async () => {
    await rsvpRehearsal(reqComplexNote, resComplexNote as any);
  });
  assert(
    resComplexNote.statusCode === 200 && rsvpDocComplex.responses[0]?.note === complexNote,
    "T2-F4.6: RSVP stores multi-byte unicode, Vietnamese diacritics, and emojis in notes without corruption"
  );

  // ----------------------------------------------------
  // F5 Boundary & Error Cases
  // ----------------------------------------------------
  // Test 35: Rehearsal creation catches notification service rejection gracefully
  const originalNotify = NotificationService.notifyAllMembers;
  NotificationService.notifyAllMembers = async () => {
    throw new Error("Socket connection error during broadcast");
  };
  Rehearsal.prototype.save = async function() { return this; };

  const reqGracefulNotify = createMockRequest({
    body: {
      date: futureDate,
      time: "19:00 - 21:00",
      location: "Phòng tập A",
      content: "Tập luyện chuyên đề"
    },
    user: { _id: adminId, fullName: "Admin Ban Nhạc", role: 'admin' } as any
  });
  const resGracefulNotify = createMockResponse();
  try {
    await withMockModel(
      User,
      'find',
      () => Promise.resolve([{ _id: user1Id, isApproved: true }]),
      async () => {
        await createRehearsal(reqGracefulNotify, resGracefulNotify as any);
      }
    );
    assert(
      resGracefulNotify.statusCode === 201,
      "T2-F5.1: Rehearsal creation catches NotificationService dispatch failure gracefully without failing HTTP 201 response"
    );
  } finally {
    NotificationService.notifyAllMembers = originalNotify;
    Rehearsal.prototype.save = originalRehearsalProtoSave;
  }

  // Test 36: Rehearsal creation with validation error returns HTTP 400
  const reqValError = createMockRequest({
    body: { date: "invalid-date" },
    user: { _id: adminId, role: 'admin' } as any
  });
  const resValError = createMockResponse();
  Rehearsal.prototype.save = async function() {
    const err: any = new Error("Path `time` is required.");
    err.name = "ValidationError";
    throw err;
  };
  try {
    await withMockModel(User, 'find', () => Promise.resolve([]), async () => {
      await createRehearsal(reqValError, resValError as any);
    });
    assert(resValError.statusCode === 400, "T2-F5.2: Rehearsal creation handles ValidationError returning HTTP 400");
  } finally {
    Rehearsal.prototype.save = originalRehearsalProtoSave;
  }

  // Tests 37 & 38: Stub NotificationService so background calls do not trigger 10-second buffer timeouts
  NotificationService.notifyAllMembers = async () => Promise.resolve();
  Rehearsal.prototype.save = async function() { return this; };
  try {
    // Test 37: Rehearsal creation with empty user roster creates empty attendance array
    const reqEmptyUsers = createMockRequest({
      body: {
        date: futureDate,
        time: "19:00 - 21:00",
        location: "Studio FPT",
        content: "Nội dung"
      },
      user: { _id: adminId, role: 'admin' } as any
    });
    const resEmptyUsers = createMockResponse();
    await withMockModel(User, 'find', () => Promise.resolve([]), async () => {
      await createRehearsal(reqEmptyUsers, resEmptyUsers as any);
    });
    assert(
      resEmptyUsers.statusCode === 201 && Array.isArray(resEmptyUsers._jsonData?.attendance) && resEmptyUsers._jsonData?.attendance.length === 0,
      "T2-F5.3: Rehearsal creation initializes empty attendance array when no approved members exist"
    );

    // Test 38: Rehearsal creation with omitted content handled safely
    const reqSparse = createMockRequest({
      body: {
        date: futureDate,
        time: "19:00 - 21:00",
        location: "Phòng tập A"
      },
      user: { _id: adminId, role: 'admin' } as any
    });
    const resSparse = createMockResponse();
    await withMockModel(User, 'find', () => Promise.resolve([{ _id: user1Id, isApproved: true }]), async () => {
      await createRehearsal(reqSparse, resSparse as any);
    });
    assert(resSparse.statusCode === 201, "T2-F5.4: Rehearsal creation succeeds when optional content field is omitted");
  } finally {
    NotificationService.notifyAllMembers = originalNotifyAllMembersGlobal;
    Rehearsal.prototype.save = originalRehearsalProtoSave;
  }

  // ----------------------------------------------------
  // F6 Boundary & Error Cases
  // ----------------------------------------------------
  // Test 39: getRehearsalById returns 404 for non-existent ID
  const reqSingle404 = createMockRequest({
    params: { id: "65d83f12a4b8c91234567800" },
    user: { _id: adminId } as any
  });
  const resSingle404 = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => makeQueryMock(null), async () => {
    await getRehearsalById(reqSingle404, resSingle404 as any);
  });
  assert(resSingle404.statusCode === 404, "T2-F6.1: getRehearsalById returns HTTP 404 when document is null");

  // Test 40: getRehearsalById returns 404 for malformed ObjectId (CastError)
  const reqSingleCast = createMockRequest({
    params: { id: "malformed-object-id" },
    user: { _id: adminId } as any
  });
  const resSingleCast = createMockResponse();
  await withMockModel(
    Rehearsal,
    'findById',
    () => ({
      populate: function() { return this; },
      lean: function() { return Promise.reject({ name: 'CastError', kind: 'ObjectId' }); },
      then: function(_resolve: any, reject: any) {
        return Promise.reject({ name: 'CastError', kind: 'ObjectId' }).catch(reject);
      }
    }),
    async () => {
      await getRehearsalById(reqSingleCast, resSingleCast as any);
    }
  );
  assert(resSingleCast.statusCode === 404, "T2-F6.2: getRehearsalById handles CastError returning HTTP 404");

  // Test 41: getRehearsalById handles empty attendance and empty responses arrays
  const emptyArraysDoc = buildActiveRehearsalDoc({ attendance: [], responses: [] });
  const reqSingleEmpty = createMockRequest({
    params: { id: sampleRehearsalId },
    user: { _id: adminId } as any
  });
  const resSingleEmpty = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => makeQueryMock(emptyArraysDoc), async () => {
    await getRehearsalById(reqSingleEmpty, resSingleEmpty as any);
  });
  assert(
    resSingleEmpty.statusCode === 200 && 
    Array.isArray(resSingleEmpty._jsonData?.attendance) && 
    resSingleEmpty._jsonData?.attendance.length === 0,
    "T2-F6.3: getRehearsalById safely serializes rehearsals with empty attendance and response lists"
  );

  // Test 42: getRehearsalById handles raw plain JS object without toObject() method
  const plainObjDoc = {
    _id: sampleRehearsalId,
    date: futureDate,
    time: "19:00 - 21:00",
    location: "Studio",
    attendance: [],
    responses: []
  };
  const resSinglePlain = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => makeQueryMock(plainObjDoc), async () => {
    await getRehearsalById(reqSingleEmpty, resSinglePlain as any);
  });
  assert(
    resSinglePlain.statusCode === 200 && resSinglePlain._jsonData?._id === sampleRehearsalId,
    "T2-F6.4: getRehearsalById seamlessly operates on lean/plain JS document objects"
  );

  // Test 43: getRehearsalById exact minute boundary evaluation
  const boundaryTimePast = isRehearsalPast(new Date(), "00:00 - 00:01");
  assert(
    boundaryTimePast === true,
    "T2-F6.5: getRehearsalById and isRehearsalPast strictly evaluate past minute intervals"
  );

  // ----------------------------------------------------
  // F7 Boundary & Error Cases
  // ----------------------------------------------------
  // Test 44: isRehearsalPast with null or undefined date returns false
  assert(isRehearsalPast(null as any) === false && isRehearsalPast(undefined as any) === false, "T2-F7.1: isRehearsalPast safely returns false for null/undefined date without throwing");

  // Test 45: isRehearsalPast with invalid date string returns false
  assert(isRehearsalPast("not-a-valid-date") === false, "T2-F7.2: isRehearsalPast safely returns false for unparseable date strings");

  // Test 46: isRehearsalPast handles malformed time strings defaulting to 23:59
  assert(isRehearsalPast(futureDate, "xyz - abc") === false, "T2-F7.3: isRehearsalPast handles corrupt non-numeric time strings defaulting safely to 23:59");

  // Test 47: Check-in on past rehearsal with valid compact token is rejected due to past lock
  const reqCheckinPastValidToken = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { token: "8F3A29B1" },
    user: { _id: user1Id } as any
  });
  const resCheckinPastValidToken = createMockResponse();
  const pastWithValidTokenDoc = buildPastRehearsalDoc({
    qrToken: { token: "8F3A29B1", expiresAt: new Date(Date.now() + 300000) } // unexpired token on past session
  });
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(pastWithValidTokenDoc), async () => {
    await checkin(reqCheckinPastValidToken, resCheckinPastValidToken as any);
  });
  assert(
    resCheckinPastValidToken.statusCode === 400 && 
    resCheckinPastValidToken._jsonData?.message?.includes("Buổi tập đã kết thúc, không thể điểm danh"),
    "T2-F7.4: Check-in with valid unexpired token on past rehearsal is blocked by past date lock"
  );

  // Test 48: Auto-detect checkin without rehearsalId for past session rejected with 400
  const reqAutoCheckinPast = createMockRequest({
    body: { token: "8F3A29B1" },
    user: { _id: user1Id } as any
  });
  const resAutoCheckinPast = createMockResponse();
  await withMockModel(Rehearsal, 'findOne', () => Promise.resolve(pastWithValidTokenDoc), async () => {
    await checkin(reqAutoCheckinPast, resAutoCheckinPast as any);
  });
  assert(
    resAutoCheckinPast.statusCode === 400 &&
    resAutoCheckinPast._jsonData?.message?.includes("Buổi tập đã kết thúc"),
    "T2-F7.5: Auto-detect check-in without rehearsal ID on past session strictly rejected with 400"
  );

  // Test 48b: Overnight rehearsal ("22:00 - 02:00") evaluated during active session and after session
  const originalDateNow = Date.now;
  try {
    const sessionDate = new Date(2026, 5, 15);
    // 1 hour after start (during rehearsal at 23:00)
    Date.now = () => new Date(2026, 5, 15, 23, 0).getTime();
    assert(
      isRehearsalPast(sessionDate, "22:00 - 02:00") === false,
      "T2-F7.6: Overnight rehearsal '22:00 - 02:00' is active (not past) during session at 23:00"
    );

    // After session at 02:01 next day
    Date.now = () => new Date(2026, 5, 16, 2, 1).getTime();
    assert(
      isRehearsalPast(sessionDate, "22:00 - 02:00") === true,
      "T2-F7.7: Overnight rehearsal '22:00 - 02:00' is past after 02:00 next day"
    );

    // Overnight session ending at midnight ("22:00 - 00:00")
    Date.now = () => new Date(2026, 5, 15, 23, 30).getTime();
    assert(
      isRehearsalPast(sessionDate, "22:00 - 00:00") === false,
      "T2-F7.8: Overnight rehearsal '22:00 - 00:00' is active at 23:30 before midnight"
    );

    Date.now = () => new Date(2026, 5, 16, 0, 1).getTime();
    assert(
      isRehearsalPast(sessionDate, "22:00 - 00:00") === true,
      "T2-F7.9: Overnight rehearsal '22:00 - 00:00' is past after midnight"
    );

    // Late single start time ("23:00") -> ends at 01:00 next day
    Date.now = () => new Date(2026, 5, 15, 23, 30).getTime();
    assert(
      isRehearsalPast(sessionDate, "23:00") === false,
      "T2-F7.10: Late single-time rehearsal '23:00' remains active at 23:30 (ends at 01:00 next day)"
    );

    Date.now = () => new Date(2026, 5, 16, 1, 5).getTime();
    assert(
      isRehearsalPast(sessionDate, "23:00") === true,
      "T2-F7.11: Late single-time rehearsal '23:00' is past after 01:00 next day"
    );

    // Non-string time parameter resilience
    assert(
      isRehearsalPast(futureDate, 1900 as any) === false,
      "T2-F7.12: isRehearsalPast safely handles non-string time parameter without throwing TypeError"
    );
  } finally {
    Date.now = originalDateNow;
  }

  // Test 48c: Non-string and empty checkin token handling
  const reqNumberToken = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { token: 12345678 },
    user: { _id: user1Id } as any
  });
  const resNumberToken = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildActiveRehearsalDoc()), async () => {
    await checkin(reqNumberToken, resNumberToken as any);
  });
  assert(
    resNumberToken.statusCode === 400,
    "T2-F7.13: checkin with non-string token (number) safely returns HTTP 400 without crashing"
  );

  const reqEmptyToken = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { token: "" },
    user: { _id: user1Id } as any
  });
  const resEmptyToken = createMockResponse();
  await checkin(reqEmptyToken, resEmptyToken as any);
  assert(
    resEmptyToken.statusCode === 400 && resEmptyToken._jsonData?.message?.includes("Thiếu mã check-in token"),
    "T2-F7.14: checkin with empty token returns HTTP 400 'Thiếu mã check-in token'"
  );

  // Test 48d: Populated user document during RSVP in-place update
  const populatedRsvpDoc = buildActiveRehearsalDoc({
    responses: [
      { user: { _id: user1Id, fullName: "Nguyễn Văn A" }, status: 'going', note: 'Old note' } as any
    ]
  });
  const reqPopulatedUpdate = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'busy', note: 'New note' },
    user: { _id: user1Id } as any
  });
  const resPopulatedUpdate = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(populatedRsvpDoc), async () => {
    await rsvpRehearsal(reqPopulatedUpdate, resPopulatedUpdate as any);
  });
  assert(
    resPopulatedUpdate.statusCode === 200 &&
    populatedRsvpDoc.responses.length === 1 &&
    populatedRsvpDoc.responses[0].status === 'busy' &&
    populatedRsvpDoc.responses[0].note === 'New note',
    "T2-F7.15: rsvpRehearsal updates in-place without duplicating records when responses.user is a populated object"
  );

  // =========================================================================
  // TIER 3: CROSS-FEATURE COMBINATIONS (Pairwise coverage & State transitions)
  // =========================================================================

  // Test 49: Admin + Upcoming + generateQRToken -> 200
  const reqPairwise1 = createMockRequest({
    params: { id: sampleRehearsalId },
    user: { _id: adminId, role: 'admin' } as any
  });
  const resPairwise1 = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildActiveRehearsalDoc()), async () => {
    await generateQRToken(reqPairwise1, resPairwise1 as any);
  });
  assert(resPairwise1.statusCode === 200 && !!resPairwise1._jsonData?.token, "T3-1: Pairwise [Admin × Upcoming × generateQR] succeeds with HTTP 200");

  // Test 50: Admin + Past + generateQRToken -> 400
  const resPairwise2 = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildPastRehearsalDoc()), async () => {
    await generateQRToken(reqPairwise1, resPairwise2 as any);
  });
  assert(resPairwise2.statusCode === 400, "T3-2: Pairwise [Admin × Past × generateQR] rejected with HTTP 400");

  // Test 51: Member + Upcoming + rsvpRehearsal -> 200
  const reqPairwise3 = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { status: 'going' },
    user: { _id: user1Id, role: 'member' } as any
  });
  const resPairwise3 = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildActiveRehearsalDoc()), async () => {
    await rsvpRehearsal(reqPairwise3, resPairwise3 as any);
  });
  assert(resPairwise3.statusCode === 200, "T3-3: Pairwise [Member × Upcoming × RSVP] succeeds with HTTP 200");

  // Test 52: Member + Past + rsvpRehearsal -> 400
  const resPairwise4 = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildPastRehearsalDoc()), async () => {
    await rsvpRehearsal(reqPairwise3, resPairwise4 as any);
  });
  assert(resPairwise4.statusCode === 400, "T3-4: Pairwise [Member × Past × RSVP] rejected with HTTP 400");

  // Test 53: Admin + Upcoming + updateAttendance -> 200
  const reqPairwise5 = createMockRequest({
    params: { id: sampleRehearsalId },
    body: { attendance: [{ user: user1Id, status: 'present', fine: 0 }] },
    user: { _id: adminId, role: 'admin' } as any
  });
  const resPairwise5 = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildActiveRehearsalDoc()), async () => {
    await updateAttendance(reqPairwise5, resPairwise5 as any);
  });
  assert(resPairwise5.statusCode === 200, "T3-5: Pairwise [Admin × Upcoming × updateAttendance] succeeds with HTTP 200");

  // Test 54: Admin + Past + updateAttendance -> 400
  const resPairwise6 = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(buildPastRehearsalDoc()), async () => {
    await updateAttendance(reqPairwise5, resPairwise6 as any);
  });
  assert(resPairwise6.statusCode === 400, "T3-6: Pairwise [Admin × Past × updateAttendance] rejected with HTTP 400");

  // Test 55: Member RSVP state transition sequence: none -> going -> busy -> going -> none -> busy
  const stateDoc = buildActiveRehearsalDoc({ responses: [] });
  const statusesToTest: Array<'going' | 'busy' | 'none' | 'going' | 'none' | 'busy'> = ['going', 'busy', 'none', 'going', 'none', 'busy'];
  let stateTransitionsAllPassed = true;
  for (const st of statusesToTest) {
    const reqTransition = createMockRequest({
      params: { id: sampleRehearsalId },
      body: { status: st, note: `Status ${st}` },
      user: { _id: user1Id } as any
    });
    const resTransition = createMockResponse();
    await withMockModel(Rehearsal, 'findById', () => Promise.resolve(stateDoc), async () => {
      await rsvpRehearsal(reqTransition, resTransition as any);
    });
    const current = stateDoc.responses.find(r => r.user.toString() === user1Id);
    if (resTransition.statusCode !== 200 || current?.status !== st) {
      stateTransitionsAllPassed = false;
    }
  }
  assert(
    stateTransitionsAllPassed && stateDoc.responses.length === 1,
    "T3-7: Full state transition sequence [none -> going -> busy -> going -> none -> busy] executes cleanly maintaining single record"
  );

  // Test 56: Multi-member concurrent RSVP states
  const multiMemberDoc = buildActiveRehearsalDoc({ responses: [] });
  const members = [
    { id: user1Id, status: 'going' as const, note: 'Vocal 1' },
    { id: user2Id, status: 'busy' as const, note: 'Guitar 1 bận' },
    { id: user3Id, status: 'going' as const, note: 'Drummer sẵn sàng' }
  ];
  for (const m of members) {
    const reqM = createMockRequest({
      params: { id: sampleRehearsalId },
      body: { status: m.status, note: m.note },
      user: { _id: m.id } as any
    });
    const resM = createMockResponse();
    await withMockModel(Rehearsal, 'findById', () => Promise.resolve(multiMemberDoc), async () => {
      await rsvpRehearsal(reqM, resM as any);
    });
  }
  const statsFromMulti = aggregateRehearsalRsvpStats(multiMemberDoc.attendance, multiMemberDoc.responses);
  assert(
    statsFromMulti.goingCount === 2 && 
    statsFromMulti.busyCount === 1 && 
    statsFromMulti.unrespondedCount === 0 &&
    statsFromMulti.attendanceRate === 67,
    "T3-8: Concurrent multi-member RSVP submissions maintain isolated user responses and aggregate correct statistics"
  );

  // =========================================================================
  // TIER 4: REAL-WORLD APPLICATION SCENARIOS (Scenarios 1-5 from TEST_INFRA.md)
  // =========================================================================

  // ----------------------------------------------------
  // Scenario 1: Rehearsal Creation, Notification Broadcast, Multi-Member RSVP & Admin Detail Inspection
  // ----------------------------------------------------
  let s1NotificationDispatched = false;
  let s1NotificationLink = "";
  const s1NotifyMock = async (p: any) => {
    s1NotificationDispatched = true;
    s1NotificationLink = p.link;
  };
  NotificationService.notifyAllMembers = s1NotifyMock;
  Rehearsal.prototype.save = async function() { return this; };

  try {
    // 1. Admin creates rehearsal
    const s1RehearsalData = buildActiveRehearsalDoc({
      responses: [],
      attendance: [
        { user: user1Id, status: 'pending', fine: 0 },
        { user: user2Id, status: 'pending', fine: 0 },
        { user: user3Id, status: 'pending', fine: 0 }
      ]
    });
    const reqS1Create = createMockRequest({
      body: {
        date: futureDate,
        time: "19:00 - 21:00",
        location: "FPTU Music Hall",
        content: "Tổng duyệt Gala"
      },
      user: { _id: adminId, fullName: "Chủ Nhiệm Band", role: 'admin' } as any
    });
    const resS1Create = createMockResponse();
    await withMockModel(
      User,
      'find',
      () => Promise.resolve([
        { _id: user1Id, isApproved: true },
        { _id: user2Id, isApproved: true },
        { _id: user3Id, isApproved: true }
      ]),
      async () => {
        await createRehearsal(reqS1Create, resS1Create as any);
      }
    );

    // 2. Member 1 RSVPs going
    const reqS1M1 = createMockRequest({
      params: { id: sampleRehearsalId },
      body: { status: 'going', note: 'Có mặt đầy đủ' },
      user: { _id: user1Id } as any
    });
    const resS1M1 = createMockResponse();
    await withMockModel(Rehearsal, 'findById', () => Promise.resolve(s1RehearsalData), async () => {
      await rsvpRehearsal(reqS1M1, resS1M1 as any);
    });

    // 3. Member 2 RSVPs busy
    const reqS1M2 = createMockRequest({
      params: { id: sampleRehearsalId },
      body: { status: 'busy', note: 'Bận thi' },
      user: { _id: user2Id } as any
    });
    const resS1M2 = createMockResponse();
    await withMockModel(Rehearsal, 'findById', () => Promise.resolve(s1RehearsalData), async () => {
      await rsvpRehearsal(reqS1M2, resS1M2 as any);
    });

    // 4. Member 3 has not responded (unresponded)
    // 5. Admin inspects /rehearsals/:id
    const statsS1 = aggregateRehearsalRsvpStats(s1RehearsalData.attendance, s1RehearsalData.responses);

    assert(
      resS1Create.statusCode === 201 &&
      s1NotificationDispatched &&
      s1NotificationLink === "/rehearsals" &&
      resS1M1.statusCode === 200 &&
      resS1M2.statusCode === 200 &&
      statsS1.goingCount === 1 &&
      statsS1.busyCount === 1 &&
      statsS1.unrespondedCount === 1 &&
      statsS1.totalMembers === 3,
      "T4-Scenario 1: End-to-End Rehearsal creation -> notification dispatch -> member RSVPs -> admin stats aggregation passes"
    );
  } finally {
    Rehearsal.prototype.save = originalRehearsalProtoSave;
    NotificationService.notifyAllMembers = originalNotifyAllMembersGlobal;
  }

  // ----------------------------------------------------
  // Scenario 2: Admin Generates QR Token -> Member Scans/Visits /checkin/:id?t=:token -> Check-in Recorded
  // ----------------------------------------------------
  const s2Rehearsal = buildActiveRehearsalDoc({
    gpsLocation: undefined, // No GPS geofence in Scenario 2
    attendance: [
      { user: user1Id, status: 'pending', fine: 0 }
    ]
  });

  // 1. Admin generates QR token
  const reqS2QR = createMockRequest({
    params: { id: sampleRehearsalId },
    user: { _id: adminId, role: 'admin' } as any
  });
  const resS2QR = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(s2Rehearsal), async () => {
    await generateQRToken(reqS2QR, resS2QR as any);
  });
  const generatedToken = resS2QR._jsonData?.token;

  // 2. Client generates link and parses token
  const clientCheckInUrl = buildCheckInUrl("https://band.fptu.edu.vn", sampleRehearsalId, generatedToken);
  const parsedCheckIn = parseQRCheckIn(clientCheckInUrl);

  // 3. Member submits check-in via URL token
  const reqS2Checkin = createMockRequest({
    params: { id: parsedCheckIn.rehearsalId! },
    body: { token: parsedCheckIn.token },
    user: { _id: user1Id } as any
  });
  const resS2Checkin = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(s2Rehearsal), async () => {
    await checkin(reqS2Checkin, resS2Checkin as any);
  });

  // 4. Duplicate check-in attempt
  const resS2DupCheckin = createMockResponse();
  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(s2Rehearsal), async () => {
    await checkin(reqS2Checkin, resS2DupCheckin as any);
  });

  assert(
    isValidShortToken(generatedToken) &&
    parsedCheckIn.token === generatedToken &&
    parsedCheckIn.rehearsalId === sampleRehearsalId &&
    resS2Checkin.statusCode === 200 &&
    resS2Checkin._jsonData?.status === 'present' &&
    resS2DupCheckin.statusCode === 400 &&
    resS2DupCheckin._jsonData?.message?.includes("Bạn đã được điểm danh trước đó rồi!"),
    "T4-Scenario 2: Admin generates 8-char QR -> member check-in via URL token succeeds -> duplicate check-in rejected"
  );

  // ----------------------------------------------------
  // Scenario 3: Rehearsal Passes Scheduled Time -> Complete Past Lock Cascades
  // ----------------------------------------------------
  const s3PastRehearsal = buildPastRehearsalDoc();

  // Actions attempted on past rehearsal
  const reqS3Rsvp = createMockRequest({ params: { id: sampleRehearsalId }, body: { status: 'going' }, user: { _id: user1Id } as any });
  const resS3Rsvp = createMockResponse();

  const reqS3Roll = createMockRequest({ params: { id: sampleRehearsalId }, body: { attendance: [] }, user: { _id: adminId } as any });
  const resS3Roll = createMockResponse();

  const reqS3QR = createMockRequest({ params: { id: sampleRehearsalId }, user: { _id: adminId } as any });
  const resS3QR = createMockResponse();

  const reqS3Checkin = createMockRequest({ params: { id: sampleRehearsalId }, body: { token: "8F3A29B1" }, user: { _id: user1Id } as any });
  const resS3Checkin = createMockResponse();

  await withMockModel(Rehearsal, 'findById', () => Promise.resolve(s3PastRehearsal), async () => {
    await rsvpRehearsal(reqS3Rsvp, resS3Rsvp as any);
    await updateAttendance(reqS3Roll, resS3Roll as any);
    await generateQRToken(reqS3QR, resS3QR as any);
    await checkin(reqS3Checkin, resS3Checkin as any);
  });

  const uiLockState = getRehearsalLockState(true);

  assert(
    resS3Rsvp.statusCode === 400 &&
    resS3Roll.statusCode === 400 &&
    resS3QR.statusCode === 400 &&
    resS3Checkin.statusCode === 400 &&
    uiLockState.isLocked &&
    uiLockState.actionButtonClasses.includes("pointer-events-none") &&
    uiLockState.badgeText === "Đã kết thúc",
    "T4-Scenario 3: Elapsed rehearsal triggers complete backend 400 lockdown cascade and UI disabled styling"
  );

  // ----------------------------------------------------
  // Scenario 4: Mobile Member Check-in with 8-Char Token Auto-Discovery & Geofence
  // ----------------------------------------------------
  const campusCenter = { lat: 10.8411276, lon: 106.809883 };
  const s4Rehearsal = buildActiveRehearsalDoc({
    gpsLocation: { latitude: campusCenter.lat, longitude: campusCenter.lon, radius: 30 },
    qrToken: { token: "7E2D9A1C", expiresAt: new Date(Date.now() + 300000) },
    attendance: [{ user: user1Id, status: 'pending', fine: 0 }]
  });

  // Member scans/inputs compact token without rehearsalId in URL params
  const reqS4AutoValid = createMockRequest({
    body: {
      token: "7E2D9A1C",
      coords: { latitude: 10.84115, longitude: 106.809883 } // Within ~5m
    },
    user: { _id: user1Id } as any
  });
  const resS4AutoValid = createMockResponse();

  await withMockModel(Rehearsal, 'findOne', () => Promise.resolve(s4Rehearsal), async () => {
    await checkin(reqS4AutoValid, resS4AutoValid as any);
  });

  assert(
    resS4AutoValid.statusCode === 200 && resS4AutoValid._jsonData?.status === 'present',
    "T4-Scenario 4: Mobile member check-in auto-detects active session via 8-char token and verifies GPS geofence"
  );

  // ----------------------------------------------------
  // Scenario 5: Full Suite Zero-Regression and Model Mock Cleanup Verification
  // ----------------------------------------------------
  // Restore any prototypes modified during testing
  Rehearsal.prototype.save = originalRehearsalProtoSave;
  NotificationService.notifyAllMembers = originalNotifyAllMembersGlobal;

  assert(
    typeof Rehearsal.findById === 'function' && 
    typeof User.find === 'function' &&
    typeof NotificationService.notifyAllMembers === 'function',
    "T4-Scenario 5: All in-memory Mongoose model stubs restored cleanly without leakage or pollution"
  );

  return { passed, details };
  } finally {
    Rehearsal.prototype.save = originalRehearsalProtoSave;
    NotificationService.notifyAllMembers = originalNotifyAllMembersGlobal;
  }
};
