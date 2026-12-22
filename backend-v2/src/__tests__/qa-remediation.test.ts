/**
 * Suite 9: QA Remediation Regression Suite (R1-R5)
 * Covers: qrToken/PII redaction, 4-status attendance 'excused' ("Phép") + server-side fines,
 * Notification IDOR 404, awaited notifyAllMembers, private Socket room, RSVP note validation/clearing,
 * Past Date Lock 400 + GPS bypass link, and client/server overnight time parity.
 */

import Rehearsal from '../models/Rehearsal';
import User from '../models/User';
import Notification from '../models/Notification';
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
import { markAsRead } from '../controllers/notification.controller';
import { NotificationService } from '../services/notification.service';
import { SocketService } from '../services/socket.service';
import {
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

  return { passed, details };
};
