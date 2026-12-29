import { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { OAuth2Client } from 'google-auth-library';
import User from '../models/User';
import { NotificationService } from '../services/notification.service';
import { AuthenticatedRequest } from '../middleware/auth';
import { getJwtSecret, getGoogleClientId, getGoogleAllowedDomains } from '../config/env';

export interface GoogleProfilePayload {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  picture?: string;
}

export type GoogleTokenVerifier = (idToken: string, clientId: string) => Promise<GoogleProfilePayload | null>;

const defaultGoogleTokenVerifier: GoogleTokenVerifier = async (idToken, clientId) => {
  const client = new OAuth2Client(clientId);
  const ticket = await client.verifyIdToken({ idToken, audience: clientId });
  const payload = ticket.getPayload();
  if (!payload || !payload.sub || !payload.email) return null;
  return {
    sub: payload.sub,
    email: payload.email,
    email_verified: Boolean(payload.email_verified),
    name: payload.name,
    picture: payload.picture,
  };
};

let googleTokenVerifier: GoogleTokenVerifier = defaultGoogleTokenVerifier;

export const setGoogleTokenVerifier = (fn: GoogleTokenVerifier | null): void => {
  googleTokenVerifier = fn || defaultGoogleTokenVerifier;
};

export const generateToken = (id: any, tokenVersion: number = 0): string => {
  return jwt.sign({ id, tokenVersion }, getJwtSecret(), { expiresIn: '30d' });
};

export const register = async (req: Request, res: Response): Promise<void> => {
  try {
    const { fullName, username, password, email, phone, role, instrument } = req.body;
    if (!fullName || !username || !password) {
       res.status(400).json({ message: "Vui lòng nhập đủ: Họ tên, Username, Mật khẩu" });
       return;
    }
    const query: any[] = [{ username }];
    if (email) query.push({ email });
    
    const userExists = await User.findOne({ $or: query });
    if (userExists) {
       res.status(400).json({ message: "Tên đăng nhập hoặc Email đã tồn tại!" });
       return;
    }

    // R3: Người dùng mới không được tự chọn role, mặc định là 'student'
    // và mặc định ở trạng thái chưa kích hoạt / chờ duyệt (isApproved: false, status: 'pending', isActive: false)
    const user = await User.create({
      fullName: fullName.trim(),
      username: username.trim(),
      email: email ? email.trim() : undefined,
      phone: phone ? phone.trim() : "",
      password,
      role: 'student',
      status: 'pending',
      isApproved: false,
      isActive: false,
      instrument: instrument && typeof instrument === 'string' ? instrument.trim() : 'Chưa phân công'
    });
    
    if (user) {
      // Gửi thông báo cho Admin & Cán bộ
      await NotificationService.notifyAdmins({ 
        message: `Thành viên mới đăng ký: ${fullName}. Đang chờ bạn duyệt!`, 
        link: '/members',
        type: 'warning'
      });

      res.status(201).json({
        _id: user._id,
        fullName: user.fullName,
        username: user.username,
        email: user.email,
        role: user.role,
        status: user.status,
        isApproved: user.isApproved,
        isActive: user.isActive,
        message: "Đăng ký thành công! Tài khoản của bạn đang chờ quản trị viên phê duyệt."
      });
    } else {
      res.status(400).json({ message: "Dữ liệu không hợp lệ" });
    }
  } catch (error: any) {
    res.status(500).json({ message: "Lỗi Server: " + error.message });
  }
};

// Progressive Lockout Policy Helper
export interface LockoutTierInfo {
  isTriggered: boolean;
  durationMs: number;
  minutes: number;
  tierLevel: number;
}

export const getLockoutTier = (attempts: number): LockoutTierInfo => {
  if (attempts === 5) {
    return { isTriggered: true, durationMs: 5 * 60 * 1000, minutes: 5, tierLevel: 1 };
  }
  if (attempts === 8) {
    return { isTriggered: true, durationMs: 15 * 60 * 1000, minutes: 15, tierLevel: 2 };
  }
  if (attempts === 11) {
    return { isTriggered: true, durationMs: 60 * 60 * 1000, minutes: 60, tierLevel: 3 };
  }
  if (attempts >= 14 && (attempts - 14) % 3 === 0) {
    const tierLevel = 4 + Math.floor((attempts - 14) / 3);
    return { isTriggered: true, durationMs: 24 * 60 * 60 * 1000, minutes: 1440, tierLevel };
  }
  return { isTriggered: false, durationMs: 0, minutes: 0, tierLevel: 0 };
};

export const getNextLockoutThreshold = (attempts: number): number => {
  if (attempts < 5) return 5;
  if (attempts < 8) return 8;
  if (attempts < 11) return 11;
  const next = 14 + Math.ceil((attempts - 13) / 3) * 3;
  return next > attempts ? next : attempts + 3;
};

export const login = async (req: Request, res: Response): Promise<void> => {
  try {
    const { username, password } = req.body;
    if (!username || typeof username !== 'string' || !password || typeof password !== 'string' || !username.trim() || !password.trim()) {
      res.status(400).json({ success: false, message: "Tên đăng nhập và mật khẩu phải là chuỗi ký tự hợp lệ!" });
      return;
    }
    const user = await User.findOne({ $or: [{ username }, { email: username }] });
    if (!user) {
       res.status(400).json({ message: "Sai thông tin tên đăng nhập hoặc email" });
       return;
    }
    if (user.status === 'banned') {
       res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa' });
       return;
    }
    // R3: Kiểm tra tài khoản chưa được phê duyệt kích hoạt
    const isApprovedAndActive = (user.isApproved === true && user.status === 'active') || ((user as any).isActive === true && user.status === 'active');
    if (!isApprovedAndActive && user.role !== 'admin' && user.role !== 'system') {
       res.status(403).json({ success: false, message: "Tài khoản của bạn đang chờ quản trị viên phê duyệt" });
       return;
    }

    // Tự động đồng bộ các cờ trạng thái cho tài khoản đã được kích hoạt/phê duyệt
    if (isApprovedAndActive && (!(user as any).isActive || !user.isApproved || user.status !== 'active')) {
      user.isApproved = true;
      user.isActive = true;
      user.status = 'active';
      await user.save();
    }

    // --- R1: Check Account Lockout ---
    const now = Date.now();
    if (user.lockUntil && new Date(user.lockUntil).getTime() > now) {
      const lockDate = new Date(user.lockUntil);
      const pad = (n: number) => n.toString().padStart(2, '0');
      const timeStr = `${pad(lockDate.getHours())}:${pad(lockDate.getMinutes())}:${pad(lockDate.getSeconds())}`;
      const reason = (user.failedLoginAttempts || 0) <= 5 ? "do nhập sai mật khẩu quá 5 lần" : "do tiếp tục nhập sai mật khẩu quá nhiều lần";
      res.status(429).json({
        success: false,
        message: `Tài khoản bị tạm khóa đến [${timeStr}] ${reason}`
      });
      return;
    }

    const isMatch = await user.matchPassword(password); 
    if (!isMatch) {
      // Nếu đã quá 24 giờ kể từ lần khóa trước, đặt lại chu kỳ theo dõi
      let attempts = user.failedLoginAttempts || 0;
      if (user.lockUntil && (now - new Date(user.lockUntil).getTime() > 24 * 60 * 60 * 1000)) {
        attempts = 0;
      }
      attempts += 1;
      user.failedLoginAttempts = attempts;

      const lockoutTier = getLockoutTier(attempts);

      if (lockoutTier.isTriggered) {
        const lockUntilDate = new Date(now + lockoutTier.durationMs);
        user.lockUntil = lockUntilDate;
        await user.save();

        const pad = (n: number) => n.toString().padStart(2, '0');
        const timeStr = `${pad(lockUntilDate.getHours())}:${pad(lockUntilDate.getMinutes())}:${pad(lockUntilDate.getSeconds())}`;
        const reason = attempts === 5 
          ? `do nhập sai mật khẩu quá 5 lần (tạm khóa ${lockoutTier.minutes} phút)`
          : `do tiếp tục nhập sai mật khẩu (tái phạm lần ${lockoutTier.tierLevel}, tạm khóa ${lockoutTier.minutes >= 60 ? `${lockoutTier.minutes / 60} giờ` : `${lockoutTier.minutes} phút`})`;

        res.status(429).json({
          success: false,
          message: `Tài khoản bị tạm khóa đến [${timeStr}] ${reason}`,
          lockMinutes: lockoutTier.minutes,
          failedLoginAttempts: attempts
        });
        return;
      } else {
        user.lockUntil = null;
        await user.save();

        const nextThreshold = getNextLockoutThreshold(attempts);
        const remainingAttempts = nextThreshold - attempts;

        res.status(400).json({
          success: false,
          message: `Mật khẩu không chính xác. Bạn còn ${remainingAttempts} lần thử trước khi tài khoản bị tạm khóa!`,
          failedLoginAttempts: attempts,
          remainingAttempts
        });
        return;
      }
    }
    
    // --- R1: Reset lockout counter and lockUntil on successful login ---
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    await user.save();

    res.json({
      _id: user._id,
      username: user.username,
      fullName: user.fullName,
      role: user.role,
      token: generateToken(user._id, user.tokenVersion ?? 0),
      mustChangePassword: user.mustChangePassword
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const googleLogin = async (req: Request, res: Response): Promise<void> => {
  try {
    const credential = req.body?.credential;
    if (typeof credential !== 'string' || !credential.trim()) {
      res.status(400).json({ success: false, message: "Thiếu mã xác thực Google (credential)!" });
      return;
    }

    const clientId = getGoogleClientId();
    if (!clientId) {
      res.status(503).json({ success: false, message: "Tính năng đăng nhập Google chưa được cấu hình trên máy chủ!" });
      return;
    }

    let payload: GoogleProfilePayload | null = null;
    try {
      payload = await googleTokenVerifier(credential.trim(), clientId);
    } catch {
      res.status(401).json({ success: false, message: "Mã xác thực Google không hợp lệ hoặc đã hết hạn!" });
      return;
    }

    if (!payload || !payload.sub || !payload.email) {
      res.status(401).json({ success: false, message: "Mã xác thực Google không hợp lệ hoặc đã hết hạn!" });
      return;
    }

    if (!payload.email_verified) {
      res.status(403).json({ success: false, message: "Email Google của bạn chưa được xác minh!" });
      return;
    }

    const normalizedEmail = payload.email.trim().toLowerCase();
    const allowedDomains = getGoogleAllowedDomains();
    if (allowedDomains.length > 0) {
      const emailDomain = normalizedEmail.split('@')[1] || '';
      if (!allowedDomains.includes(emailDomain)) {
        res.status(403).json({
          success: false,
          message: "Chỉ cho phép đăng nhập bằng email thuộc tên miền được cấp phép!"
        });
        return;
      }
    }

    const escapedEmail = normalizedEmail.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existingUser = await User.findOne({
      $or: [
        { googleId: payload.sub },
        { email: { $regex: new RegExp(`^${escapedEmail}$`, 'i') } }
      ]
    });

    if (existingUser) {
      if (existingUser.status === 'banned') {
        res.status(403).json({ success: false, message: "Tài khoản của bạn đã bị khóa" });
        return;
      }

      const isApprovedAndActive = Boolean(
        existingUser.isApproved ||
        existingUser.role === 'admin' ||
        existingUser.role === 'system' ||
        (existingUser as any).isActive ||
        existingUser.status === 'active'
      );

      if (!isApprovedAndActive) {
        res.status(403).json({
          success: false,
          pendingApproval: true,
          message: "Tài khoản của bạn đang chờ quản trị viên phê duyệt"
        });
        return;
      }

      existingUser.googleId = payload.sub;
      existingUser.authProvider =
        !existingUser.authProvider || existingUser.authProvider === 'local'
          ? 'both'
          : existingUser.authProvider;
      if (!existingUser.avatar && payload.picture) {
        existingUser.avatar = payload.picture;
      }
      existingUser.isApproved = true;
      existingUser.isActive = true;
      existingUser.status = 'active';
      existingUser.failedLoginAttempts = 0;
      existingUser.lockUntil = null;
      await existingUser.save();

      res.status(200).json({
        _id: existingUser._id,
        username: existingUser.username,
        fullName: existingUser.fullName,
        email: existingUser.email,
        role: existingUser.role,
        avatar: existingUser.avatar,
        token: generateToken(existingUser._id, existingUser.tokenVersion ?? 0),
        mustChangePassword: existingUser.mustChangePassword
      });
      return;
    }

    // Tạo tài khoản mới ở trạng thái chờ duyệt khi email Google chưa tồn tại
    const emailPrefix = normalizedEmail.split('@')[0] || 'member';
    const baseUsername = emailPrefix.replace(/[^a-z0-9._-]/g, '') || 'member';
    let finalUsername = baseUsername;
    const usernameExists = await User.findOne({ username: finalUsername });
    if (usernameExists) {
      finalUsername = `${baseUsername}_${crypto.randomBytes(2).toString('hex')}`;
    }

    const randomInternalPassword = crypto.randomBytes(32).toString('hex');
    const newUser = await User.create({
      fullName: (payload.name || baseUsername).trim(),
      username: finalUsername,
      email: normalizedEmail,
      phone: '',
      password: randomInternalPassword,
      role: 'student',
      status: 'pending',
      isApproved: false,
      isActive: false,
      mustChangePassword: false,
      instrument: 'Chưa phân công',
      googleId: payload.sub,
      avatar: payload.picture || '',
      authProvider: 'google'
    });

    try {
      await NotificationService.notifyAdmins({
        message: `Thành viên mới đăng ký qua Google: ${newUser.fullName} (${normalizedEmail}). Đang chờ bạn duyệt!`,
        link: '/members',
        type: 'warning'
      });
    } catch {
      // Không làm gián đoạn phản hồi đăng ký nếu dịch vụ thông báo tạm lỗi
    }

    res.status(202).json({
      success: true,
      pendingApproval: true,
      _id: newUser._id,
      fullName: newUser.fullName,
      username: newUser.username,
      email: newUser.email,
      role: newUser.role,
      status: newUser.status,
      isApproved: newUser.isApproved,
      message: "Đăng ký bằng Google thành công! Tài khoản của bạn đang chờ quản trị viên phê duyệt."
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: "Lỗi Server: " + error.message });
  }
};

export const generateRandomPassword = (length = 8): string => {
  const uppers = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lowers = 'abcdefghjkmnpqrstuvwxyz';
  const numbers = '23456789';
  const all = uppers + lowers + numbers;

  const bytes = crypto.randomBytes(length);
  const pwd = [
    uppers[bytes[0] % uppers.length],
    lowers[bytes[1] % lowers.length],
    numbers[bytes[2] % numbers.length],
  ];
  for (let i = 3; i < length; i++) {
    pwd.push(all[bytes[i] % all.length]);
  }
  for (let i = pwd.length - 1; i > 0; i--) {
    const j = bytes[i % bytes.length] % (i + 1);
    [pwd[i], pwd[j]] = [pwd[j], pwd[i]];
  }
  return pwd.join('');
};

export const adminCreateUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const { fullName, email, username, phone, role, instrument } = req.body; 
    if (!fullName || !fullName.trim()) {
       res.status(400).json({ message: "Vui lòng nhập Họ và tên thành viên" });
       return;
    }

    // Phân vai: sinh viên, giảng viên, quản trị viên, v.v.
    const validRoles = ['admin', 'manager', 'staff', 'lecturer', 'student', 'member'];
    const assignedRole = role && validRoles.includes(role) ? role : 'student';

    // Tạo username nếu chưa có
    let chosenUsername = username?.trim();
    if (!chosenUsername) {
      if (email && email.includes('@')) {
        chosenUsername = email.split('@')[0].trim().toLowerCase();
      } else {
        chosenUsername = fullName
          .trim()
          .toLowerCase()
          .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9]/g, "");
      }
    }
    if (!chosenUsername) {
      chosenUsername = `user${Math.floor(1000 + Math.random() * 9000)}`;
    }

    // Đảm bảo username không trùng lặp
    let finalUsername = chosenUsername;
    let counter = 1;
    while (await User.findOne({ username: finalUsername })) {
      finalUsername = `${chosenUsername}${Math.floor(100 + Math.random() * 900)}`;
      counter++;
      if (counter > 10) {
        finalUsername = `${chosenUsername}_${Date.now().toString().slice(-4)}`;
        break;
      }
    }

    // Kiểm tra email nếu có
    if (email && email.trim()) {
      const emailExists = await User.findOne({ email: email.trim().toLowerCase() });
      if (emailExists) {
        res.status(400).json({ message: "Email này đã được sử dụng bởi thành viên khác!" });
        return;
      }
    }

    // Cấp mật khẩu ngẫu nhiên an toàn (8 ký tự)
    const rawPassword = generateRandomPassword(8);

    const user = new User({
      username: finalUsername,
      email: email && email.trim() ? email.trim().toLowerCase() : undefined,
      phone: phone ? phone.trim() : "",
      password: rawPassword, // Được băm qua pre('save') bằng bcrypt
      fullName: fullName.trim(),
      role: assignedRole,
      instrument: instrument ? instrument.trim() : 'Chưa phân công',
      mustChangePassword: true,
      status: 'active',
      isApproved: true,
      isActive: true
    });

    await user.save();

    res.status(201).json({
      _id: user._id,
      fullName: user.fullName,
      username: user.username,
      email: user.email,
      phone: user.phone,
      role: user.role,
      instrument: user.instrument,
      mustChangePassword: user.mustChangePassword,
      status: user.status,
      isApproved: user.isApproved,
      tempPassword: rawPassword,
      message: "Tạo tài khoản thành viên thành công!"
    });
  } catch (e: any) {
    res.status(500).json({ message: "Lỗi tạo tài khoản: " + e.message });
  }
};

export const changePasswordFirstTime = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { newPassword } = req.body;
    if (!req.user) {
       res.status(401).json({ message: "Không tìm thấy người dùng" });
       return;
    }
    if (!newPassword || newPassword.length < 6) {
       res.status(400).json({ message: "Mật khẩu mới phải có tối thiểu 6 ký tự!" });
       return;
    }
    const user = await User.findById(req.user._id);
    if (!user) {
       res.status(404).json({ message: "Không tìm thấy tài khoản" });
       return;
    }
    user.password = newPassword; 
    user.mustChangePassword = false; 
    user.tokenVersion = (user.tokenVersion || 0) + 1; // R3: Invalidate previous tokens
    await user.save();
    res.json({ message: "Đổi mật khẩu thành công!" });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const getMe = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
       res.status(401).json({ message: "Chưa xác thực" });
       return;
    }
    const user = await User.findById(req.user._id).select('-password');
    res.json(user);
  } catch (error: any) {
    res.status(500).json({ message: "Lỗi Server" });
  }
};

export const getAllUsers = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const isAdminUser = req.user?.role === 'admin';
    const projection = isAdminUser
      ? '-password'
      : '-password -email -phone -googleId -calendarSync -faceDescriptor -gpsHome';
    const users = await User.find().select(projection).sort({ createdAt: -1 });

    if (!isAdminUser) {
      const redactedUsers = (users || []).map((u: any) => {
        const obj = typeof u?.toObject === 'function' ? u.toObject() : { ...u };
        delete obj.password;
        delete obj.email;
        delete obj.phone;
        delete obj.googleId;
        delete obj.calendarSync;
        delete obj.faceDescriptor;
        delete obj.gpsHome;
        return obj;
      });
      res.json(redactedUsers);
      return;
    }

    res.json(users);
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const resetUserPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
       res.status(404).json({ message: "Không tìm thấy người dùng" });
       return;
    }
    const rawPassword = generateRandomPassword(8);
    user.password = rawPassword; 
    user.mustChangePassword = true; 
    user.isApproved = true; 
    user.isActive = true;
    user.status = 'active';
    user.failedLoginAttempts = 0;
    user.lockUntil = null;
    user.tokenVersion = (user.tokenVersion || 0) + 1; // R3: Invalidate previous tokens
    await user.save(); 
    res.json({ 
      message: `Đã reset mật khẩu của ${user.fullName}`,
      tempPassword: rawPassword,
      username: user.username,
      fullName: user.fullName
    });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const approveUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const { role } = req.body;
    const updateData: any = { isApproved: true, status: 'active', isActive: true };
    const validRoles = ['student', 'lecturer', 'admin', 'manager', 'staff', 'member'];
    if (role && validRoles.includes(role)) {
      updateData.role = role;
    }

    const user = await User.findByIdAndUpdate(req.params.id, updateData, { new: true }).select('-password');
    if (!user) {
       res.status(404).json({ message: "Không tìm thấy thành viên" });
       return;
    }
    // Gửi thông báo cho User được duyệt
    await NotificationService.notifyUser(user._id.toString(), { 
      message: `Chúc mừng! Tài khoản của bạn đã được duyệt với vai trò "${user.role}". Hãy bắt đầu hoạt động cùng FPTU Band!`, 
      type: 'success' 
    });
    res.json({ message: `Đã duyệt thành viên: ${user.fullName}`, user });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteUser = async (req: Request, res: Response): Promise<void> => {
  try {
    await User.findByIdAndDelete(req.params.id);
    res.json({ message: "Đã xóa thành viên khỏi ban nhạc" });
  } catch (error: any) {
    res.status(500).json({ message: error.message });
  }
};
