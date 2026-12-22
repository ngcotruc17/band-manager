/**
 * Suite 10: Security Hardening Regression Suite (P1-P3 Fixes)
 * Covers:
 * - P1 (F1): POST /api/finance RBAC (admin only) & strict payload validation
 * - P1 (F2): GET /api/dashboard qrToken redaction on nextRehearsal
 * - P1 (F3): Centralized getJwtSecret() & STRICT_ENV fail-fast in production
 * - P2 (F4): Upload MIME + extension allowlist & relative upload path storage
 * - P3 (F5): updateUserByAdmin / deleteUserByAdmin self-protection & tokenVersion revocation
 */

import Transaction from '../models/Transaction';
import Rehearsal from '../models/Rehearsal';
import Show from '../models/Show';
import User from '../models/User';
import Song from '../models/Song';
import { createTransaction } from '../controllers/finance.controller';
import { getDashboardData } from '../controllers/dashboard.controller';
import { addSong } from '../controllers/library.controller';
import { updateUserByAdmin, deleteUserByAdmin } from '../controllers/user.controller';
import { DEFAULT_JWT_SECRET, getJwtSecret, validateEnv } from '../config/env';
import { validateUploadFile } from '../middleware/upload';
import { admin } from '../middleware/auth';
import financeRoutes from '../routes/finance.routes';
import { createMockRequest, createMockResponse, createMockNext, withMockModel } from './test-utils';

export const runSecurityHardeningTests = async (): Promise<{ passed: boolean; details: string[] }> => {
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

  const adminId = '65d83f12a4b8c91234567801';
  const memberId = '65d83f12a4b8c91234567802';

  const origTransactionSave = Transaction.prototype.save;
  const origSongSave = Song.prototype.save;
  const origEnv = {
    NODE_ENV: process.env.NODE_ENV,
    JWT_SECRET: process.env.JWT_SECRET,
    STRICT_ENV: process.env.STRICT_ENV,
    WEBHOOK_SECRET: process.env.WEBHOOK_SECRET,
  };

  try {
    // =========================================================================
    // P1 (F1): POST /api/finance RBAC & Validation
    // =========================================================================
    const postFinanceLayer = (financeRoutes as any).stack.find(
      (l: any) => l.route && l.route.path === '/' && l.route.methods?.post
    );
    const hasAdminMiddleware = Boolean(
      postFinanceLayer && postFinanceLayer.route.stack.some((s: any) => s.handle === admin)
    );
    assert(hasAdminMiddleware, 'P1-F1.1: finance.routes POST / enforces admin middleware');

    {
      const req = createMockRequest({
        user: { _id: memberId, role: 'student' },
        body: { title: 'Fake income', amount: 1000000, type: 'income', category: 'other' },
      });
      const res = createMockResponse();
      await createTransaction(req, res as any);
      assert(res.statusCode === 403, 'P1-F1.2: createTransaction rejects non-admin member with HTTP 403');
    }

    {
      const req = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        body: { title: '   ', amount: 50000, type: 'expense' },
      });
      const res = createMockResponse();
      await createTransaction(req, res as any);
      assert(res.statusCode === 400, 'P1-F1.3: createTransaction rejects blank title with HTTP 400');
    }

    {
      const req = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        body: { title: 'Mua dây đàn', amount: -50000, type: 'expense' },
      });
      const res = createMockResponse();
      await createTransaction(req, res as any);
      assert(res.statusCode === 400, 'P1-F1.4: createTransaction rejects amount <= 0 with HTTP 400');
    }

    {
      const req = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        body: { title: 'Mua dây đàn', amount: 'not-a-number', type: 'expense' },
      });
      const res = createMockResponse();
      await createTransaction(req, res as any);
      assert(res.statusCode === 400, 'P1-F1.5: createTransaction rejects NaN amount with HTTP 400');
    }

    {
      const req = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        body: { title: 'Giao dịch sai loại', amount: 100000, type: 'transfer' },
      });
      const res = createMockResponse();
      await createTransaction(req, res as any);
      assert(res.statusCode === 400, 'P1-F1.6: createTransaction rejects invalid type with HTTP 400');
    }

    {
      (Transaction.prototype as any).save = async function () {
        return this;
      };
      const reqExp = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        body: { title: '  Mua dây đàn  ', amount: 150000, type: 'expense', category: 'equipment' },
      });
      const resExp = createMockResponse();
      await createTransaction(reqExp, resExp as any);

      const reqInc = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        body: { title: 'Tài trợ CLB', amount: 500000, type: 'income', category: 'other' },
      });
      const resInc = createMockResponse();
      await createTransaction(reqInc, resInc as any);

      assert(
        resExp.statusCode === 201 &&
          resExp._jsonData?.amount === -150000 &&
          resExp._jsonData?.title === 'Mua dây đàn' &&
          resInc.statusCode === 201 &&
          resInc._jsonData?.amount === 500000,
        'P1-F1.7: createTransaction allows admin with valid payload and signs expense/income correctly'
      );
      Transaction.prototype.save = origTransactionSave;
    }

    // =========================================================================
    // P1 (F2): GET /api/dashboard qrToken redaction
    // =========================================================================
    {
      let capturedSelect: string | null = null;
      const sampleRehearsal = {
        _id: '65d83f12a4b8c9123456789c',
        date: new Date(Date.now() + 86400000),
        time: '19:00 - 21:00',
        location: 'Phòng 041',
        content: 'Tập setlist',
        qrToken: { token: 'ABCD1234', expiresAt: new Date(Date.now() + 300000) },
      };

      await withMockModel(Rehearsal, 'find', async () => [], async () => {
        await withMockModel(
          Rehearsal,
          'findOne',
          () => ({
            sort: () => ({
              select: async (proj: string) => {
                capturedSelect = proj;
                const copy = { ...sampleRehearsal };
                if (proj === '-qrToken') delete (copy as any).qrToken;
                return copy;
              },
            }),
          }),
          async () => {
            await withMockModel(Show, 'find', () => ({ sort: async () => [] }), async () => {
              await withMockModel(User, 'countDocuments', async () => 12, async () => {
                const req = createMockRequest({ user: { _id: memberId, role: 'student' } });
                const res = createMockResponse();
                await getDashboardData(req, res as any);
                assert(
                  res.statusCode === 200 &&
                    capturedSelect === '-qrToken' &&
                    res._jsonData?.nextRehearsal &&
                    !('qrToken' in res._jsonData.nextRehearsal),
                  'P1-F2.1: getDashboardData excludes qrToken via .select("-qrToken") and deletes it'
                );
              });
            });
          }
        );
      });
    }

    // Defensive deletion even if mock query ignores .select()
    {
      const sampleRehearsal = {
        _id: '65d83f12a4b8c9123456789d',
        date: new Date(Date.now() + 86400000),
        time: '18:00',
        location: 'Phòng 042',
        qrToken: { token: 'LEAKED99', expiresAt: new Date(Date.now() + 300000) },
      };
      await withMockModel(Rehearsal, 'find', async () => [], async () => {
        await withMockModel(Rehearsal, 'findOne', () => ({ sort: async () => sampleRehearsal }), async () => {
          await withMockModel(Show, 'find', () => ({ sort: async () => [] }), async () => {
            await withMockModel(User, 'countDocuments', async () => 5, async () => {
              const req = createMockRequest({ user: { _id: memberId, role: 'student' } });
              const res = createMockResponse();
              await getDashboardData(req, res as any);
              assert(
                res.statusCode === 200 && res._jsonData?.nextRehearsal?.qrToken === undefined,
                'P1-F2.2: getDashboardData strips qrToken defensively even without Mongoose .select()'
              );
            });
          });
        });
      });
    }

    // =========================================================================
    // P1 (F3): Centralized getJwtSecret() & STRICT_ENV fail-fast
    // =========================================================================
    {
      process.env.JWT_SECRET = 'custom_runtime_secret_xyz';
      const dynamicMatch = getJwtSecret() === 'custom_runtime_secret_xyz';
      delete process.env.JWT_SECRET;
      const fallbackMatch = getJwtSecret() === DEFAULT_JWT_SECRET;
      assert(
        dynamicMatch && fallbackMatch,
        'P1-F3.1: getJwtSecret reads process.env.JWT_SECRET dynamically with explicit default'
      );
    }

    {
      process.env.NODE_ENV = 'production';
      process.env.STRICT_ENV = 'true';
      process.env.JWT_SECRET = DEFAULT_JWT_SECRET;
      process.env.WEBHOOK_SECRET = 'webhook_secret_ok';
      let threw = false;
      try {
        validateEnv();
      } catch {
        threw = true;
      }
      assert(threw, 'P1-F3.2: validateEnv throws in production + STRICT_ENV=true with default JWT_SECRET');
    }

    {
      process.env.NODE_ENV = 'production';
      process.env.STRICT_ENV = 'true';
      process.env.JWT_SECRET = 'super_strong_production_secret_987654321';
      process.env.WEBHOOK_SECRET = 'webhook_secret_ok';
      let threw = false;
      try {
        validateEnv();
      } catch {
        threw = true;
      }
      assert(!threw, 'P1-F3.3: validateEnv succeeds in production + STRICT_ENV=true with strong JWT_SECRET');
    }

    // =========================================================================
    // P2 (F4): Upload allowlist & relative public upload paths
    // =========================================================================
    {
      const validPdf = validateUploadFile('application/pdf', 'sheet_nhac.PDF');
      const validMp3 = validateUploadFile('audio/mpeg', 'beat.mp3');
      const validM4a = validateUploadFile('audio/mp4', 'demo.m4a');
      const validWav = validateUploadFile('audio/wav', 'track.wav');
      assert(
        validPdf.allowed && validMp3.allowed && validM4a.allowed && validWav.allowed,
        'P2-F4.1: validateUploadFile accepts valid PDF & audio MIME+extension pairs'
      );
    }

    {
      const badHtml = validateUploadFile('application/pdf', 'evil.html');
      const badSvg = validateUploadFile('application/pdf', 'xss.svg');
      const badExe = validateUploadFile('audio/mpeg', 'malware.exe');
      const mismatch = validateUploadFile('audio/mpeg', 'sheet.pdf');
      assert(
        !badHtml.allowed && !badSvg.allowed && !badExe.allowed && !mismatch.allowed,
        'P2-F4.2: validateUploadFile rejects spoofed MIME types and mismatched/unsafe extensions'
      );
    }

    {
      (Song.prototype as any).save = async function () {
        return this;
      };
      const req = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        body: { title: 'Test Relative Path Song' },
      });
      (req as any).files = {
        sheet: [{ filename: 'file-123.pdf', path: 'D:\\ProjectVSC\\band-booking-app\\backend-v2\\uploads\\file-123.pdf' }],
        beat: [{ filename: 'file-456.mp3', path: '/opt/render/project/uploads/file-456.mp3' }],
      };
      const res = createMockResponse();
      await addSong(req, res as any);
      assert(
        res.statusCode === 201 &&
          res._jsonData?.sheetUrl === 'uploads/file-123.pdf' &&
          res._jsonData?.beatUrl === 'uploads/file-456.mp3',
        'P2-F4.3: addSong stores relative uploads/<filename> paths instead of absolute disk paths'
      );
      Song.prototype.save = origSongSave;
    }

    // =========================================================================
    // P3 (F5): updateUserByAdmin / deleteUserByAdmin protections & revocation
    // =========================================================================
    {
      const req = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        params: { id: adminId },
      });
      const res = createMockResponse();
      await deleteUserByAdmin(req, res as any);
      assert(res.statusCode === 400, 'P3-F5.1: deleteUserByAdmin blocks admin from deleting themselves (HTTP 400)');
    }

    {
      const reqBan = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        params: { id: adminId },
        body: { status: 'banned' },
      });
      const resBan = createMockResponse();
      await updateUserByAdmin(reqBan, resBan as any);

      const reqDemote = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        params: { id: adminId },
        body: { role: 'student' },
      });
      const resDemote = createMockResponse();
      await updateUserByAdmin(reqDemote, resDemote as any);

      const reqInvalidRole = createMockRequest({
        user: { _id: adminId, role: 'admin' },
        params: { id: memberId },
        body: { role: 'superadmin' },
      });
      const resInvalidRole = createMockResponse();
      await updateUserByAdmin(reqInvalidRole, resInvalidRole as any);

      assert(
        resBan.statusCode === 400 && resDemote.statusCode === 400 && resInvalidRole.statusCode === 400,
        'P3-F5.2: updateUserByAdmin blocks self-ban, self-demotion, and invalid role values (HTTP 400)'
      );
    }

    {
      let capturedUpdate: any = null;
      await withMockModel(
        User,
        'findByIdAndUpdate',
        (id: string, update: any) => {
          capturedUpdate = { id, update };
          return {
            select: async () => ({ _id: id, role: update.$set?.role || 'student', status: update.$set?.status || 'banned' }),
          };
        },
        async () => {
          await withMockModel(User, 'findByIdAndDelete', async (id: string) => ({ _id: id }), async () => {
            const reqBan = createMockRequest({
              user: { _id: adminId, role: 'admin' },
              params: { id: memberId },
              body: { status: 'banned' },
            });
            const resBan = createMockResponse();
            await updateUserByAdmin(reqBan, resBan as any);

            const reqDel = createMockRequest({
              user: { _id: adminId, role: 'admin' },
              params: { id: memberId },
            });
            const resDel = createMockResponse();
            await deleteUserByAdmin(reqDel, resDel as any);

            const next = createMockNext();
            admin(createMockRequest({ user: { _id: memberId, role: 'student' } }), createMockResponse() as any, next);

            assert(
              resBan.statusCode === 200 &&
                capturedUpdate?.update?.$inc?.tokenVersion === 1 &&
                capturedUpdate?.update?.$set?.status === 'banned' &&
                resDel.statusCode === 200 &&
                !next.called,
              'P3-F5.3: updateUserByAdmin increments tokenVersion on ban and deleteUserByAdmin removes other user'
            );
          });
        }
      );
    }
  } finally {
    Transaction.prototype.save = origTransactionSave;
    Song.prototype.save = origSongSave;

    if (origEnv.NODE_ENV === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origEnv.NODE_ENV;

    if (origEnv.JWT_SECRET === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = origEnv.JWT_SECRET;

    if (origEnv.STRICT_ENV === undefined) delete process.env.STRICT_ENV;
    else process.env.STRICT_ENV = origEnv.STRICT_ENV;

    if (origEnv.WEBHOOK_SECRET === undefined) delete process.env.WEBHOOK_SECRET;
    else process.env.WEBHOOK_SECRET = origEnv.WEBHOOK_SECRET;
  }

  return { passed, details };
};
