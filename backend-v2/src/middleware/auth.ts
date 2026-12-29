import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import User, { IUser } from '../models/User';
import { getJwtSecret } from '../config/env';

export interface AuthenticatedRequest extends Request {
  user?: IUser;
}

export const protect = async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<any> => {
  let token;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    try {
      token = req.headers.authorization.split(' ')[1];
      const decoded = jwt.verify(token, getJwtSecret()) as { id: string; tokenVersion?: number };

      const user = await User.findById(decoded.id).select('-password');
      if (!user) {
        return res.status(401).json({ message: "Không tìm thấy người dùng" });
      }

      req.user = user as IUser;

      // --- R3: Verify Token Version (Token Revocation Guard) ---
      const userTokenVersion = user.tokenVersion ?? 0;
      const decodedTokenVersion = decoded.tokenVersion ?? 0;
      if (decodedTokenVersion !== userTokenVersion) {
        return res.status(401).json({
          message: "Phiên đăng nhập đã hết hạn hoặc mật khẩu đã thay đổi. Vui lòng đăng nhập lại."
        });
      }

      if (req.user.status === 'banned') {
        return res.status(403).json({ success: false, message: 'Tài khoản của bạn đã bị khóa' });
      }

      if (!req.user.isApproved && req.user.role !== 'admin' && req.user.role !== 'system') {
         return res.status(403).json({ message: "Tài khoản chưa được duyệt." });
      }

      return next();
    } catch (error) {
      console.error(error);
      return res.status(401).json({ message: "Token không hợp lệ" });
    }
  }

  if (!token) {
    return res.status(401).json({ message: "Bạn chưa đăng nhập" });
  }
};

export const admin = (req: AuthenticatedRequest, res: Response, next: NextFunction): any => {
  if (req.user && req.user.role === 'admin') {
    return next();
  } else {
    return res.status(403).json({ message: "Chỉ Admin mới có quyền này" });
  }
};

// Cán bộ phòng ban (CTSV / Bộ môn) hoặc Admin phụ trách duyệt và xếp lịch biểu diễn
export const canManageShows = (req: AuthenticatedRequest, res: Response, next: NextFunction): any => {
  if (req.user && (req.user.role === 'admin' || req.user.role === 'manager' || req.user.role === 'staff')) {
    return next();
  } else {
    return res.status(403).json({ message: "Chỉ Admin hoặc Cán bộ phòng ban phụ trách xếp show mới có quyền này" });
  }
};

// Admin hoặc Giảng viên được phép xem danh sách thành viên ban nhạc (read-only đối với Giảng viên)
export const canViewUsers = (req: AuthenticatedRequest, res: Response, next: NextFunction): any => {
  if (req.user && (req.user.role === 'admin' || req.user.role === 'lecturer')) {
    return next();
  } else {
    return res.status(403).json({ message: "Chỉ Admin hoặc Giảng viên mới có quyền xem danh sách thành viên" });
  }
};
