/**
 * Suite 11: Google Sign-In (ID Token Flow) Regression Suite
 * Covers 12 test cases across validation, domain restrictions, linking, RBAC blocks,
 * auto-registration pending approval, username collision handling, and route registration.
 */

import jwt from 'jsonwebtoken';
import User from '../models/User';
import { NotificationService } from '../services/notification.service';
import { googleLogin, setGoogleTokenVerifier } from '../controllers/auth.controller';
import authRoutes from '../routes/auth.routes';
import { getJwtSecret } from '../config/env';
import { createMockRequest, createMockResponse, withMockModel } from './test-utils';

export const runGoogleAuthTests = async (): Promise<{ passed: boolean; details: string[] }> => {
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

  const origGoogleClientId = process.env.GOOGLE_CLIENT_ID;
  const origAllowedDomains = process.env.GOOGLE_ALLOWED_DOMAINS;
  const origNotifyAdmins = NotificationService.notifyAdmins;

  const TEST_CLIENT_ID = 'test-client-id.apps.googleusercontent.com';

  try {
    // 1. Missing credential -> HTTP 400
    {
      process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
      delete process.env.GOOGLE_ALLOWED_DOMAINS;
      const req = createMockRequest({ body: {} });
      const res = createMockResponse();
      await googleLogin(req, res as any);
      assert(res.statusCode === 400, 'Google Auth 1: Missing credential returns HTTP 400');
    }

    // 2. Missing GOOGLE_CLIENT_ID -> HTTP 503
    {
      delete process.env.GOOGLE_CLIENT_ID;
      const req = createMockRequest({ body: { credential: 'some.fake.token' } });
      const res = createMockResponse();
      await googleLogin(req, res as any);
      assert(res.statusCode === 503, 'Google Auth 2: Unconfigured GOOGLE_CLIENT_ID returns HTTP 503');
    }

    process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;

    // 3. Invalid / expired token -> HTTP 401
    {
      setGoogleTokenVerifier(async () => {
        throw new Error('Invalid token signature');
      });
      const req = createMockRequest({ body: { credential: 'bad.jwt.token' } });
      const res = createMockResponse();
      await googleLogin(req, res as any);
      assert(res.statusCode === 401, 'Google Auth 3: Invalid/expired Google ID token returns HTTP 401');
    }

    // 4. Unverified email -> HTTP 403
    {
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-unverified',
        email: 'unverified@gmail.com',
        email_verified: false,
        name: 'Unverified User',
      }));
      const req = createMockRequest({ body: { credential: 'valid.structure.token' } });
      const res = createMockResponse();
      await googleLogin(req, res as any);
      assert(res.statusCode === 403, 'Google Auth 4: Unverified Google email returns HTTP 403');
    }

    // 5. Email outside GOOGLE_ALLOWED_DOMAINS -> HTTP 403
    {
      process.env.GOOGLE_ALLOWED_DOMAINS = 'fpt.edu.vn,fe.edu.vn';
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-gmail',
        email: 'outsider@gmail.com',
        email_verified: true,
        name: 'Outsider',
      }));
      const req = createMockRequest({ body: { credential: 'valid.token' } });
      const res = createMockResponse();
      await googleLogin(req, res as any);
      assert(res.statusCode === 403, 'Google Auth 5: Email outside GOOGLE_ALLOWED_DOMAINS returns HTTP 403');
    }

    // 6. Email inside GOOGLE_ALLOWED_DOMAINS is permitted
    {
      process.env.GOOGLE_ALLOWED_DOMAINS = 'fpt.edu.vn, fe.edu.vn';
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-fpt',
        email: 'sv@fpt.edu.vn',
        email_verified: true,
        name: 'Sinh Viên FPT',
      }));
      const existingFptUser: any = {
        _id: '65d83f12a4b8c91234567901',
        username: 'svfpt',
        fullName: 'Sinh Viên FPT',
        email: 'sv@fpt.edu.vn',
        role: 'student',
        status: 'active',
        isApproved: true,
        isActive: true,
        tokenVersion: 2,
        authProvider: 'google',
        googleId: 'google-sub-fpt',
        mustChangePassword: false,
        save: async function () {
          return this;
        },
      };
      await withMockModel(User, 'findOne', async () => existingFptUser, async () => {
        const req = createMockRequest({ body: { credential: 'valid.fpt.token' } });
        const res = createMockResponse();
        await googleLogin(req, res as any);
        assert(
          res.statusCode === 200 && Boolean(res._jsonData?.token),
          'Google Auth 6: Email inside GOOGLE_ALLOWED_DOMAINS logs in with HTTP 200'
        );
      });
    }

    delete process.env.GOOGLE_ALLOWED_DOMAINS;

    // 7. Existing local active user matching email -> auto-link googleId, authProvider='both', reset lockout
    {
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-link',
        email: 'Member@Gmail.com',
        email_verified: true,
        name: 'Local Member',
        picture: 'https://lh3.googleusercontent.com/avatar.png',
      }));
      let saved = false;
      const localUser: any = {
        _id: '65d83f12a4b8c91234567902',
        username: 'localmember',
        fullName: 'Local Member',
        email: 'member@gmail.com',
        role: 'student',
        status: 'active',
        isApproved: true,
        isActive: true,
        tokenVersion: 3,
        authProvider: 'local',
        failedLoginAttempts: 4,
        lockUntil: new Date(Date.now() + 60000),
        avatar: '',
        mustChangePassword: false,
        save: async function () {
          saved = true;
          return this;
        },
      };
      await withMockModel(User, 'findOne', async () => localUser, async () => {
        const req = createMockRequest({ body: { credential: 'valid.link.token' } });
        const res = createMockResponse();
        await googleLogin(req, res as any);
        const decoded = res._jsonData?.token
          ? (jwt.verify(res._jsonData.token, getJwtSecret()) as any)
          : null;
        assert(
          res.statusCode === 200 &&
            saved &&
            localUser.googleId === 'google-sub-link' &&
            localUser.authProvider === 'both' &&
            localUser.avatar === 'https://lh3.googleusercontent.com/avatar.png' &&
            localUser.failedLoginAttempts === 0 &&
            localUser.lockUntil === null &&
            decoded?.tokenVersion === 3,
          'Google Auth 7: Existing local user auto-links googleId, sets both, resets lockout, issues JWT with tokenVersion'
        );
      });
    }

    // 8. Existing Google user by googleId -> HTTP 200 + JWT
    {
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-existing',
        email: 'googleuser@gmail.com',
        email_verified: true,
        name: 'Google User',
      }));
      const googleUser: any = {
        _id: '65d83f12a4b8c91234567903',
        username: 'googleuser',
        fullName: 'Google User',
        email: 'googleuser@gmail.com',
        role: 'student',
        status: 'active',
        isApproved: true,
        isActive: true,
        tokenVersion: 1,
        googleId: 'google-sub-existing',
        authProvider: 'google',
        mustChangePassword: false,
        save: async function () {
          return this;
        },
      };
      await withMockModel(User, 'findOne', async () => googleUser, async () => {
        const req = createMockRequest({ body: { credential: 'valid.existing.token' } });
        const res = createMockResponse();
        await googleLogin(req, res as any);
        assert(
          res.statusCode === 200 && res._jsonData?._id === googleUser._id && Boolean(res._jsonData?.token),
          'Google Auth 8: Existing Google user returns HTTP 200 and valid JWT'
        );
      });
    }

    // 9. Banned user -> HTTP 403
    {
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-banned',
        email: 'banned@gmail.com',
        email_verified: true,
        name: 'Banned User',
      }));
      const bannedUser: any = {
        _id: '65d83f12a4b8c91234567904',
        email: 'banned@gmail.com',
        role: 'student',
        status: 'banned',
        isApproved: true,
      };
      await withMockModel(User, 'findOne', async () => bannedUser, async () => {
        const req = createMockRequest({ body: { credential: 'valid.banned.token' } });
        const res = createMockResponse();
        await googleLogin(req, res as any);
        assert(res.statusCode === 403, 'Google Auth 9: Banned user is rejected with HTTP 403');
      });
    }

    // 10. Pending / unapproved existing user -> HTTP 403 with pendingApproval=true
    {
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-pending',
        email: 'pending@gmail.com',
        email_verified: true,
        name: 'Pending User',
      }));
      const pendingUser: any = {
        _id: '65d83f12a4b8c91234567905',
        email: 'pending@gmail.com',
        role: 'student',
        status: 'pending',
        isApproved: false,
        isActive: false,
      };
      await withMockModel(User, 'findOne', async () => pendingUser, async () => {
        const req = createMockRequest({ body: { credential: 'valid.pending.token' } });
        const res = createMockResponse();
        await googleLogin(req, res as any);
        assert(
          res.statusCode === 403 && res._jsonData?.pendingApproval === true,
          'Google Auth 10: Pending unapproved user returns HTTP 403 with pendingApproval=true'
        );
      });
    }

    // 11. New Google email -> auto-register as pending student + notify admins -> HTTP 202
    {
      let createdDoc: any = null;
      let notifiedMessage = '';
      (NotificationService as any).notifyAdmins = async (params: any) => {
        notifiedMessage = params.message;
      };
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-new',
        email: 'newbie@gmail.com',
        email_verified: true,
        name: 'Tân Binh',
        picture: 'https://lh3.googleusercontent.com/new.png',
      }));

      await withMockModel(User, 'findOne', async () => null, async () => {
        await withMockModel(
          User,
          'create',
          async (doc: any) => {
            createdDoc = { _id: '65d83f12a4b8c91234567906', ...doc };
            return createdDoc;
          },
          async () => {
            const req = createMockRequest({ body: { credential: 'valid.new.token' } });
            const res = createMockResponse();
            await googleLogin(req, res as any);
            assert(
              res.statusCode === 202 &&
                res._jsonData?.pendingApproval === true &&
                createdDoc?.role === 'student' &&
                createdDoc?.status === 'pending' &&
                createdDoc?.isApproved === false &&
                createdDoc?.authProvider === 'google' &&
                createdDoc?.mustChangePassword === false &&
                createdDoc?.googleId === 'google-sub-new' &&
                notifiedMessage.includes('newbie@gmail.com'),
              'Google Auth 11: New Google email auto-registers as pending student, notifies admins, returns HTTP 202'
            );
          }
        );
      });
    }

    // 12. Username collision during auto-register + route registration check
    {
      let createdUsername = '';
      (NotificationService as any).notifyAdmins = async () => {};
      setGoogleTokenVerifier(async () => ({
        sub: 'google-sub-dup',
        email: 'dupuser@gmail.com',
        email_verified: true,
        name: 'Dup User',
      }));

      await withMockModel(
        User,
        'findOne',
        async (query: any) => {
          // First query checks $or (googleId/email) -> not found; second checks { username: 'dupuser' } -> collision
          if (query?.username === 'dupuser') return { _id: 'existing-id', username: 'dupuser' };
          return null;
        },
        async () => {
          await withMockModel(
            User,
            'create',
            async (doc: any) => {
              createdUsername = doc.username;
              return { _id: '65d83f12a4b8c91234567907', ...doc };
            },
            async () => {
              const req = createMockRequest({ body: { credential: 'valid.dup.token' } });
              const res = createMockResponse();
              await googleLogin(req, res as any);
              const postGoogleRoute = (authRoutes as any).stack.find(
                (l: any) => l.route && l.route.path === '/google' && l.route.methods?.post
              );
              assert(
                res.statusCode === 202 &&
                  createdUsername.startsWith('dupuser_') &&
                  Boolean(postGoogleRoute),
                'Google Auth 12: Handles username collision with suffix and registers POST /api/auth/google'
              );
            }
          );
        }
      );
    }
  } finally {
    setGoogleTokenVerifier(null);
    (NotificationService as any).notifyAdmins = origNotifyAdmins;
    if (origGoogleClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = origGoogleClientId;
    if (origAllowedDomains === undefined) delete process.env.GOOGLE_ALLOWED_DOMAINS;
    else process.env.GOOGLE_ALLOWED_DOMAINS = origAllowedDomains;
  }

  return { passed, details };
};
