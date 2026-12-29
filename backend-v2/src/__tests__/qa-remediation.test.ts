/**
 * Suite 9: QA Remediation Regression Suite (R1-R5)
 * Covers: qrToken/PII redaction, 4-status attendance 'excused' ("Phép") + server-side fines,
 * Notification IDOR 404, awaited notifyAllMembers, private Socket room, RSVP note validation/clearing,
 * Past Date Lock 400 + GPS bypass link, and client/server overnight time parity.
 */

import Rehearsal from '../models/Rehearsal';
import User from '../models/User';
import Notification from '../models/Notification';
import Show from '../models/Show';
import {
  getRehearsals,
  getRehearsalById,
  createRehearsal,
  rsvpRehearsal,
  updateAttendance,
  generateQRToken,
  checkin,
  requestGPSBypass,
  isRehearsalPast
} from '../controllers/rehearsal.controller';
import { markAsRead, sendCustomNotification } from '../controllers/notification.controller';
import { getAllUsers } from '../controllers/auth.controller';
import { createShow, updateShow } from '../controllers/show.controller';
import { admin, canViewUsers } from '../middleware/auth';
import usersRoutes from '../routes/users.routes';
import authRoutes from '../routes/auth.routes';
import { NotificationService } from '../services/notification.service';
import { SocketService } from '../services/socket.service';
import {
  createMockNext,
  createMockRequest,
  createMockResponse,
  withMockModel
} from './test-utils';

export const runQaRemediationTests = async (): Promise<{ passed: boolean; details: string[] }> => {
  const details: string[] = [];
  let passed = true;

  const assert = (condition: boolean, msg: string, failureDetail?: string) => {
    if (condition) {
      details.push(`✅ ${msg}`);
    } else {
      passed = false;
      details.push(`❌ ${msg} - ${failureDetail || 'Assertion failed'}`);
    }
  };

  const rehearsalId = '65d83f12a4b8c9123456789c';
  const adminId = '65d83f12a4b8c91234567890';
  const memberId = '65d83f12a4b8c91234567891';
  const otherMemberId = '65d83f12a4b8c91234567892';
  const futureDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const pastDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  // ----------------------------------------------------
  // 1. qrToken Redaction for Regular Members
  // ----------------------------------------------------
  const docWithToken = {
    _id: rehearsalId,
    date: futureDate,
    time: '19:00 - 21:00',
    location: 'Phòng tập A',
    attendance: [],
    responses: [],
    qrToken: { token: 'SECRET88', expiresAt: new Date(Date.now() + 300000) },
    toObject: function () {
      return { ...this };
    }
  };

  let memberUserSelect = '';
  await withMockModel(
    Rehearsal,
    'findById',
    () => ({
      populate: function (_path: string, selectFields: string) {
        memberUserSelect = selectFields;
        return this;
      },
      lean: () => Promise.resolve(docWithToken)
    }),
    async () => {
      const memberReq = createMockRequest({
        params: { id: rehearsalId },
        user: { _id: memberId, role: 'student' } as any
      });
      const memberRes = createMockResponse();
      await getRehearsalById(memberReq, memberRes as any);

      assert(
        memberRes.statusCode === 200 &&
          memberRes._jsonData?.qrToken === undefined &&
          !memberUserSelect.includes('email') &&
          !memberUserSelect.includes('phone'),
        'QA-R3.1: getRehearsalById strips qrToken and email/phone PII for regular members'
      );

      const adminReq = createMockRequest({
        params: { id: rehearsalId },
        user: { _id: adminId, role: 'admin' } as any
      });
      const adminRes = createMockResponse();
      await getRehearsalById(adminReq, adminRes as any);

      assert(
        adminRes.statusCode === 200 && adminRes._jsonData?.qrToken?.token === 'SECRET88',
        'QA-R3.2: getRehearsalById retains qrToken for admin'
      );
    }
  );

  await withMockModel(
    User,
    'find',
    () => ({
      select: () => Promise.resolve([{ _id: memberId, fullName: 'Student A' }])
    }),
    async () => {
      await withMockModel(
        Rehearsal,
        'find',
        () => ({
          populate: function () {
            return this;
          },
          sort: function () {
            return this;
          },
          lean: () => Promise.resolve([docWithToken])
        }),
        async () => {
          const listMemberReq = createMockRequest({ user: { _id: memberId, role: 'student' } as any });
          const listMemberRes = createMockResponse();
          await getRehearsals(listMemberReq, listMemberRes as any);

          const listAdminReq = createMockRequest({ user: { _id: adminId, role: 'admin' } as any });
          const listAdminRes = createMockResponse();
          await getRehearsals(listAdminReq, listAdminRes as any);

          assert(
            listMemberRes.statusCode === 200 &&
              listMemberRes._jsonData?.[0]?.qrToken === undefined &&
              listAdminRes._jsonData?.[0]?.qrToken?.token === 'SECRET88',
            'QA-R3.3: getRehearsals redacts qrToken for members and preserves it for admins'
          );
        }
      );
    }
  );

  // ----------------------------------------------------
  // 2. 4-Status Attendance ("Phép" = excused) & Server-Side Fine
  // ----------------------------------------------------
  const attendancePath: any = Rehearsal.schema.path('attendance');
  const statusEnum: string[] = attendancePath?.schema?.path('status')?.options?.enum || [];
  assert(
    statusEnum.includes('excused') &&
      statusEnum.includes('present') &&
      statusEnum.includes('late') &&
      statusEnum.includes('absent'),
    'QA-R3.4: Rehearsal schema attendance status enum supports excused ("Phép")'
  );

  const checkInTimestamp = new Date(Date.now() - 120000);
  const attDoc: any = {
    _id: rehearsalId,
    date: futureDate,
    time: '19:00 - 21:00',
    location: 'Studio',
    attendance: [
      { user: memberId, status: 'present', fine: 0, checkInTime: checkInTimestamp, method: 'qr' }
    ],
    save: async function () {
      return this;
    }
  };

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(attDoc),
    async () => {
      // Tampered client fines should be overridden by server
      const reqUpdate = createMockRequest({
        params: { id: rehearsalId },
        body: {
          attendance: [
            { user: memberId, status: 'late', fine: 0 },
            { user: otherMemberId, status: 'absent', fine: -1000 },
            { user: adminId, status: 'excused', fine: 99999 }
          ]
        },
        user: { _id: adminId, role: 'admin' } as any
      });
      const resUpdate = createMockResponse();
      await updateAttendance(reqUpdate, resUpdate as any);

      const m1 = attDoc.attendance.find((a: any) => a.user.toString() === memberId);
      const m2 = attDoc.attendance.find((a: any) => a.user.toString() === otherMemberId);
      const m3 = attDoc.attendance.find((a: any) => a.user.toString() === adminId);

      assert(
        resUpdate.statusCode === 200 &&
          m1?.fine === 50000 &&
          m2?.fine === 100000 &&
          m3?.status === 'excused' &&
          m3?.fine === 0 &&
          m1?.method === 'qr' &&
          m1?.checkInTime?.getTime() === checkInTimestamp.getTime(),
        'QA-R3.5: updateAttendance enforces server fines (50k/100k/0 for excused) & preserves checkInTime/method'
      );

      const reqInvalidArr = createMockRequest({
        params: { id: rehearsalId },
        body: { attendance: 'not-an-array' },
        user: { _id: adminId, role: 'admin' } as any
      });
      const resInvalidArr = createMockResponse();
      await updateAttendance(reqInvalidArr, resInvalidArr as any);
      assert(resInvalidArr.statusCode === 400, 'QA-R3.6: updateAttendance rejects non-array attendance with 400');

      const reqInvalidStatus = createMockRequest({
        params: { id: rehearsalId },
        body: { attendance: [{ user: memberId, status: 'hacked_status', fine: 0 }] },
        user: { _id: adminId, role: 'admin' } as any
      });
      const resInvalidStatus = createMockResponse();
      await updateAttendance(reqInvalidStatus, resInvalidStatus as any);
      assert(resInvalidStatus.statusCode === 400, 'QA-R3.7: updateAttendance rejects invalid status enum with 400');
    }
  );

  // ----------------------------------------------------
  // 3. Notification IDOR Fix & Private Socket Room
  // ----------------------------------------------------
  let capturedFilter: any = null;
  await withMockModel(
    Notification,
    'findOneAndUpdate',
    (filter: any) => {
      capturedFilter = filter;
      if (filter.recipient === memberId) {
        return Promise.resolve({ _id: filter._id, recipient: memberId, isRead: true });
      }
      return Promise.resolve(null);
    },
    async () => {
      const otherReq = createMockRequest({
        params: { id: '65d83f12a4b8c912345678aa' },
        user: { _id: otherMemberId } as any
      });
      const otherRes = createMockResponse();
      await markAsRead(otherReq, otherRes as any);

      const ownerReq = createMockRequest({
        params: { id: '65d83f12a4b8c912345678aa' },
        user: { _id: memberId } as any
      });
      const ownerRes = createMockResponse();
      await markAsRead(ownerReq, ownerRes as any);

      assert(
        otherRes.statusCode === 404 &&
          ownerRes.statusCode === 200 &&
          capturedFilter?.recipient === memberId,
        'QA-R2.1: markAsRead enforces recipient ownership (404 on IDOR, 200 for owner)'
      );
    }
  );

  // Private socket room vs global broadcast
  const origSendToRoom = SocketService.sendToRoom;
  const origBroadcast = SocketService.broadcast;
  const origNotiSave = Notification.prototype.save;
  let roomEmitArgs: any = null;
  let globalBroadcastCalled = false;
  try {
    SocketService.sendToRoom = (room: string, event: string, data: any) => {
      roomEmitArgs = { room, event, data };
    };
    SocketService.broadcast = () => {
      globalBroadcastCalled = true;
    };
    Notification.prototype.save = async function () {
      return this;
    };

    await NotificationService.notifyUser(memberId, {
      message: 'Lịch tập mới',
      link: '/rehearsals',
      type: 'info'
    });

    assert(
      !globalBroadcastCalled &&
        roomEmitArgs?.room === `user_${memberId}` &&
        roomEmitArgs?.event === 'notification:new',
      'QA-R2.2: NotificationService.notifyUser emits to private room user_<id> without global broadcast'
    );
  } finally {
    SocketService.sendToRoom = origSendToRoom;
    SocketService.broadcast = origBroadcast;
    Notification.prototype.save = origNotiSave;
  }

  // ----------------------------------------------------
  // 4. Awaited Notification Broadcast & Banned User Exclusion in createRehearsal
  // ----------------------------------------------------
  const origNotifyAll = NotificationService.notifyAllMembers;
  const origRehearsalSave = Rehearsal.prototype.save;
  let notifyCompletedBeforeResponse = false;
  const userFindFilters: any[] = [];
  try {
    Rehearsal.prototype.save = async function () {
      return this;
    };
    NotificationService.notifyAllMembers = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      notifyCompletedBeforeResponse = true;
    };

    const reqCreate = createMockRequest({
      body: { date: futureDate, time: '19:00 - 21:00', location: 'Studio A', content: 'Test' },
      user: { _id: adminId, fullName: 'Admin', role: 'admin' } as any
    });
    const resCreate = createMockResponse();

    await withMockModel(
      User,
      'find',
      (filter: any) => {
        userFindFilters.push(filter);
        return Promise.resolve([{ _id: memberId, isApproved: true }]);
      },
      async () => {
        await createRehearsal(reqCreate, resCreate as any);
      }
    );

    assert(
      resCreate.statusCode === 201 &&
        notifyCompletedBeforeResponse &&
        userFindFilters.length > 0 &&
        userFindFilters[0]?.status?.$ne === 'banned',
      'QA-R2.3: createRehearsal awaits notifyAllMembers before 201 and excludes banned users'
    );
  } finally {
    NotificationService.notifyAllMembers = origNotifyAll;
    Rehearsal.prototype.save = origRehearsalSave;
  }

  // Verify NotificationService.notifyAllMembers excludes status: 'banned'
  let notifyMembersFilter: any = null;
  const origNotiSave2 = Notification.prototype.save;
  const origSendToRoom2 = SocketService.sendToRoom;
  try {
    Notification.prototype.save = async function () {
      return this;
    };
    SocketService.sendToRoom = () => {};
    await withMockModel(
      User,
      'find',
      (filter: any) => {
        notifyMembersFilter = filter;
        return Promise.resolve([{ _id: memberId }]);
      },
      async () => {
        await NotificationService.notifyAllMembers({ message: 'Test', link: '/rehearsals', type: 'info' });
      }
    );
    assert(
      notifyMembersFilter?.isApproved === true && notifyMembersFilter?.status?.$ne === 'banned',
      'QA-R2.3b: NotificationService.notifyAllMembers excludes banned users'
    );
  } finally {
    Notification.prototype.save = origNotiSave2;
    SocketService.sendToRoom = origSendToRoom2;
  }

  // ----------------------------------------------------
  // 5. RSVP Note Validation & Clearing on 'none' / 'going'
  // ----------------------------------------------------
  const rsvpNoteDoc: any = {
    _id: rehearsalId,
    date: futureDate,
    time: '19:00 - 21:00',
    location: 'Studio A',
    responses: [{ user: memberId, status: 'busy', note: 'Bận lịch thi' }],
    save: async function () {
      return this;
    },
    populate: async function () {
      return this;
    }
  };

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(rsvpNoteDoc),
    async () => {
      // Oversized note (>500) -> 400
      const reqLongNote = createMockRequest({
        params: { id: rehearsalId },
        body: { status: 'busy', note: 'x'.repeat(501) },
        user: { _id: memberId } as any
      });
      const resLongNote = createMockResponse();
      await rsvpRehearsal(reqLongNote, resLongNote as any);
      assert(resLongNote.statusCode === 400, 'QA-R2.4: rsvpRehearsal rejects note > 500 chars with 400');

      // Non-string note -> 400
      const reqObjNote = createMockRequest({
        params: { id: rehearsalId },
        body: { status: 'busy', note: { injected: true } },
        user: { _id: memberId } as any
      });
      const resObjNote = createMockResponse();
      await rsvpRehearsal(reqObjNote, resObjNote as any);
      assert(resObjNote.statusCode === 400, 'QA-R2.5: rsvpRehearsal rejects non-string note with 400');

      // Switch to 'none' -> clears old note
      const reqNone = createMockRequest({
        params: { id: rehearsalId },
        body: { status: 'none' },
        user: { _id: memberId } as any
      });
      const resNone = createMockResponse();
      await rsvpRehearsal(reqNone, resNone as any);
      assert(
        resNone.statusCode === 200 &&
          rsvpNoteDoc.responses[0].status === 'none' &&
          rsvpNoteDoc.responses[0].note === '',
        'QA-R2.6: rsvpRehearsal clears stale note when switching to none'
      );

      // Set busy with note, then switch to 'going' without note -> clears stale busy note
      rsvpNoteDoc.responses[0] = { user: memberId, status: 'busy', note: 'Bận đột xuất' };
      const reqGoingNoNote = createMockRequest({
        params: { id: rehearsalId },
        body: { status: 'going' },
        user: { _id: memberId } as any
      });
      const resGoingNoNote = createMockResponse();
      await rsvpRehearsal(reqGoingNoNote, resGoingNoNote as any);
      assert(
        resGoingNoNote.statusCode === 200 &&
          rsvpNoteDoc.responses[0].status === 'going' &&
          rsvpNoteDoc.responses[0].note === '',
        'QA-R2.7: rsvpRehearsal clears stale busy note when switching to going without note'
      );
    }
  );

  // ----------------------------------------------------
  // 6. Past Date Lock 400 (All 5 Interactions) + GPS Bypass Link
  // ----------------------------------------------------
  const pastDoc: any = {
    _id: rehearsalId,
    date: pastDate,
    time: '19:00 - 21:00',
    location: 'Old Studio',
    attendance: [],
    responses: [],
    qrToken: { token: '8F3A29B1', expiresAt: new Date(Date.now() + 300000) }
  };

  await withMockModel(
    Rehearsal,
    'findById',
    () => Promise.resolve(pastDoc),
    async () => {
      const r1 = createMockResponse();
      await rsvpRehearsal(
        createMockRequest({ params: { id: rehearsalId }, body: { status: 'going' }, user: { _id: memberId } as any }),
        r1 as any
      );
      const r2 = createMockResponse();
      await updateAttendance(
        createMockRequest({ params: { id: rehearsalId }, body: { attendance: [] }, user: { _id: adminId, role: 'admin' } as any }),
        r2 as any
      );
      const r3 = createMockResponse();
      await generateQRToken(
        createMockRequest({ params: { id: rehearsalId }, user: { _id: adminId, role: 'admin' } as any }),
        r3 as any
      );
      const r4 = createMockResponse();
      await checkin(
        createMockRequest({ params: { id: rehearsalId }, body: { token: '8F3A29B1' }, user: { _id: memberId } as any }),
        r4 as any
      );
      const r5 = createMockResponse();
      await requestGPSBypass(
        createMockRequest({ params: { id: rehearsalId }, user: { _id: memberId, fullName: 'Member' } as any }),
        r5 as any
      );

      assert(
        r1.statusCode === 400 &&
          r2.statusCode === 400 &&
          r3.statusCode === 400 &&
          r4.statusCode === 400 &&
          r5.statusCode === 400,
        'QA-R4.1: Past Date Lock enforces HTTP 400 across all 5 rehearsal interactions'
      );
    }
  );

  // Verify GPS Bypass notification link points to /rehearsals/:id
  const origNotifyAdmins = NotificationService.notifyAdmins;
  const origSocketBroadcast2 = SocketService.broadcast;
  let capturedAdminLink = '';
  try {
    NotificationService.notifyAdmins = async (p: any) => {
      capturedAdminLink = p.link || '';
    };
    SocketService.broadcast = () => {};
    await withMockModel(
      Rehearsal,
      'findById',
      () =>
        Promise.resolve({
          _id: rehearsalId,
          date: futureDate,
          time: '19:00 - 21:00'
        }),
      async () => {
        const resBypass = createMockResponse();
        await requestGPSBypass(
          createMockRequest({ params: { id: rehearsalId }, user: { _id: memberId, fullName: 'Member A' } as any }),
          resBypass as any
        );
        assert(
          resBypass.statusCode === 200 && capturedAdminLink === `/rehearsals/${rehearsalId}`,
          'QA-R3.8: requestGPSBypass sets notification link to /rehearsals/:id'
        );
      }
    );
  } finally {
    NotificationService.notifyAdmins = origNotifyAdmins;
    SocketService.broadcast = origSocketBroadcast2;
  }

  // Verify overnight timezone-consistent helper
  const origNow = Date.now;
  try {
    const vnSessionDate = new Date('2026-06-15T00:00:00+07:00');
    Date.now = () => new Date('2026-06-15T23:30:00+07:00').getTime();
    const activeMidnight = !isRehearsalPast(vnSessionDate, '22:00 - 00:00');
    const activeLateSingle = !isRehearsalPast(vnSessionDate, '23:00');
    Date.now = () => new Date('2026-06-16T01:05:00+07:00').getTime();
    const pastLateSingle = isRehearsalPast(vnSessionDate, '23:00');
    assert(
      activeMidnight && activeLateSingle && pastLateSingle,
      'QA-R4.2: isRehearsalPast evaluates Asia/Ho_Chi_Minh overnight sessions accurately'
    );
  } finally {
    Date.now = origNow;
  }

  // ----------------------------------------------------
  // 7. Milestone 2: Custom Notification Formatting, Link & Socket Emit
  // ----------------------------------------------------
  {
    const origInsertMany = Notification.insertMany;
    const origSendToRoom = SocketService.sendToRoom;
    let capturedNotis: any[] = [];
    const emittedEvents: Array<{ room: string; event: string; data: any }> = [];

    try {
      (Notification as any).insertMany = async (docs: any[]) => {
        capturedNotis = docs.map((d, idx) => ({
          ...d,
          _id: `noti_${idx}`,
          isRead: false,
          createdAt: new Date()
        }));
        return capturedNotis;
      };
      SocketService.sendToRoom = (room: string, event: string, data: any) => {
        emittedEvents.push({ room, event, data });
      };

      await withMockModel(
        User,
        'find',
        () => Promise.resolve([{ _id: memberId, fullName: 'Member A', isApproved: true }]),
        async () => {
          // Urgent category + HTML + emoji stripping + clean link='' + socket emit
          const reqUrgent = createMockRequest({
            user: { _id: adminId, fullName: 'Admin FPTU' } as any,
            body: {
              title: 'Soundcheck T7 🔥',
              content: '<p><b>Có mặt 17h00</b> tại Sảnh Alpha 🎸</p>',
              recipientType: 'all',
              category: 'urgent'
            }
          });
          const resUrgent = createMockResponse();
          await sendCustomNotification(reqUrgent, resUrgent as any);

          const msg1 = capturedNotis[0]?.message || '';
          const hasEmoji1 = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u.test(msg1);
          assert(
            resUrgent.statusCode === 200 &&
              msg1 === '[Khẩn]: Soundcheck T7 - Có mặt 17h00 tại Sảnh Alpha' &&
              !hasEmoji1 &&
              capturedNotis[0]?.link === '' &&
              emittedEvents.length === 1 &&
              emittedEvents[0].room === `user_${memberId}` &&
              emittedEvents[0].event === 'notification:new',
            'M2-Noti.1: sendCustomNotification maps category prefix, strips HTML/emojis, sets link="", and emits socket notification:new'
          );

          // Avoid duplicate title when content starts with title
          emittedEvents.length = 0;
          const reqDup = createMockRequest({
            user: { _id: adminId, fullName: 'Admin FPTU' } as any,
            body: {
              title: 'Lịch Soundcheck T7',
              content: 'Lịch Soundcheck T7: Có mặt lúc 17h00',
              recipientType: 'all',
              category: 'show'
            }
          });
          const resDup = createMockResponse();
          await sendCustomNotification(reqDup, resDup as any);
          const msg2 = capturedNotis[0]?.message || '';
          assert(
            resDup.statusCode === 200 &&
              msg2 === '[Show diễn]: Lịch Soundcheck T7: Có mặt lúc 17h00',
            'M2-Noti.2: sendCustomNotification avoids duplicating title when content already starts with title'
          );

          // Extended_Pictographic (⏰ U+23F0, ⭐ U+2B50, ⌛ U+231B) and ZWJ (👨‍🎤) stripping
          const reqExtEmoji = createMockRequest({
            user: { _id: adminId, fullName: 'Admin FPTU' } as any,
            body: {
              title: '⏰ Nhắc lịch ⭐',
              content: '👨‍🎤 Ca sĩ có mặt lúc 18h ⌛',
              recipientType: 'all',
              category: 'general'
            }
          });
          const resExtEmoji = createMockResponse();
          await sendCustomNotification(reqExtEmoji, resExtEmoji as any);
          const msg3 = capturedNotis[0]?.message || '';
          const hasExtPic3 = /\p{Extended_Pictographic}/u.test(msg3);
          const hasZwj3 = /\u200D/.test(msg3);

          const reqOnlyExtEmoji = createMockRequest({
            user: { _id: adminId, fullName: 'Admin FPTU' } as any,
            body: {
              title: '⏰⭐',
              content: '⌛',
              recipientType: 'all',
              category: 'general'
            }
          });
          const resOnlyExtEmoji = createMockResponse();
          await sendCustomNotification(reqOnlyExtEmoji, resOnlyExtEmoji as any);

          assert(
            resExtEmoji.statusCode === 200 &&
              !hasExtPic3 &&
              !hasZwj3 &&
              msg3 === '[Thông báo]: Nhắc lịch - Ca sĩ có mặt lúc 18h' &&
              resOnlyExtEmoji.statusCode === 400,
            'M2-Noti.3: sendCustomNotification strips all Extended_Pictographic symbols and ZWJ and rejects emoji-only payloads',
            `got status=${resExtEmoji.statusCode}, msg3=${JSON.stringify(msg3)}, onlyEmojiStatus=${resOnlyExtEmoji.statusCode}`
          );
        }
      );
    } finally {
      (Notification as any).insertMany = origInsertMany;
      SocketService.sendToRoom = origSendToRoom;
    }
  }

  // ----------------------------------------------------
  // 8. Milestone 2: GET /api/users Lecturer Read-Only & PII Redaction
  // ----------------------------------------------------
  {
    const usersGetLayer = (usersRoutes as any).stack.find(
      (l: any) => l.route && l.route.path === '/' && l.route.methods?.get
    );
    const usersPostLayer = (usersRoutes as any).stack.find(
      (l: any) => l.route && l.route.path === '/' && l.route.methods?.post
    );
    const authUsersGetLayer = (authRoutes as any).stack.find(
      (l: any) => l.route && l.route.path === '/users' && l.route.methods?.get
    );

    const nextLec = createMockNext();
    const resLecMw = createMockResponse();
    canViewUsers(createMockRequest({ user: { role: 'lecturer' } as any }), resLecMw as any, nextLec);

    const nextMgr = createMockNext();
    const resMgrMw = createMockResponse();
    canViewUsers(createMockRequest({ user: { role: 'manager' } as any }), resMgrMw as any, nextMgr);

    assert(
      Boolean(usersGetLayer?.route?.stack?.some((s: any) => s.handle === canViewUsers)) &&
        Boolean(usersPostLayer?.route?.stack?.some((s: any) => s.handle === admin)) &&
        Boolean(authUsersGetLayer?.route?.stack?.some((s: any) => s.handle === admin)) &&
        nextLec.called &&
        !nextMgr.called &&
        resMgrMw.statusCode === 403,
      'M2-RBAC.1: GET /api/users allows admin & lecturer via canViewUsers while keeping mutations and /api/auth/users admin-only'
    );

    const sampleUsers = [
      {
        _id: memberId,
        fullName: 'Student A',
        username: 'studenta',
        email: 'studenta@fpt.edu.vn',
        phone: '0901234567',
        role: 'student',
        instrument: 'Guitar',
        isApproved: true
      }
    ];
    let capturedSelect = '';
    await withMockModel(
      User,
      'find',
      () => ({
        select: function (proj: string) {
          capturedSelect = proj;
          return this;
        },
        sort: async () => sampleUsers.map(u => ({ ...u }))
      }),
      async () => {
        const lecReq = createMockRequest({ user: { _id: otherMemberId, role: 'lecturer' } as any });
        const lecRes = createMockResponse();
        await getAllUsers(lecReq, lecRes as any);

        const lecSelect = capturedSelect;
        const lecFirst = lecRes._jsonData?.[0] || {};

        const admReq = createMockRequest({ user: { _id: adminId, role: 'admin' } as any });
        const admRes = createMockResponse();
        await getAllUsers(admReq, admRes as any);
        const admSelect = capturedSelect;
        const admFirst = admRes._jsonData?.[0] || {};

        assert(
          lecRes.statusCode === 200 &&
            lecSelect.includes('-email') &&
            lecSelect.includes('-phone') &&
            lecFirst.email === undefined &&
            lecFirst.phone === undefined &&
            lecFirst.fullName === 'Student A' &&
            admRes.statusCode === 200 &&
            admSelect === '-password' &&
            admFirst.email === 'studenta@fpt.edu.vn',
          'M2-RBAC.2: getAllUsers redacts email/phone PII for lecturer and preserves full non-password fields for admin'
        );
      }
    );
  }

  // ----------------------------------------------------
  // 9. Milestone 2: Show Numeric Sanitization (createShow & updateShow)
  // ----------------------------------------------------
  {
    const origShowSave = Show.prototype.save;
    let capturedUpdateQuery: any = null;
    try {
      (Show.prototype as any).save = async function () {
        return this;
      };
      const reqCreate = createMockRequest({
        user: { _id: adminId, role: 'admin' } as any,
        body: {
          title: 'Show Acoustic T7',
          customerName: 'CTSV',
          date: futureDate,
          time: '19:00',
          location: 'Sảnh Alpha',
          price: '3000000',
          deposit: '',
          extraFee: null,
          memberCount: '',
          lockRegistrationHours: ''
        }
      });
      const resCreate = createMockResponse();
      await createShow(reqCreate, resCreate as any);
      const created = resCreate._jsonData || {};

      await withMockModel(
        Show,
        'findByIdAndUpdate',
        (_id: string, updateQuery: any) => {
          capturedUpdateQuery = updateQuery;
          return Promise.resolve({ _id, title: 'Updated Show', deposit: 0, extraFee: 0 });
        },
        async () => {
          const reqUpdate = createMockRequest({
            params: { id: '65d83f12a4b8c912345678aa' },
            user: { _id: adminId, role: 'admin' } as any,
            body: {
              title: 'Updated Show',
              deposit: '',
              extraFee: null,
              memberCount: ''
            }
          });
          const resUpdate = createMockResponse();
          await updateShow(reqUpdate, resUpdate as any);

          assert(
            resCreate.statusCode === 201 &&
              created.price === 3000000 &&
              created.deposit === 0 &&
              created.extraFee === 0 &&
              created.lockRegistrationHours === 24 &&
              created.memberCount === undefined &&
              resUpdate.statusCode === 200 &&
              capturedUpdateQuery?.$set?.deposit === 0 &&
              capturedUpdateQuery?.$set?.extraFee === 0 &&
              capturedUpdateQuery?.$unset?.memberCount === 1,
            'M2-Show.1: createShow & updateShow sanitize empty/null numeric fields without overwriting defaults with null'
          );
        }
      );
    } finally {
      Show.prototype.save = origShowSave;
    }
  }

  return { passed, details };
};
