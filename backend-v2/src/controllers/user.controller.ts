import { Response } from 'express';
import User from '../models/User';
import { AuthenticatedRequest } from '../middleware/auth';

export const updateProfile = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ message: "Chưa xác thực" });
      return;
    }
    const user = await User.findById(req.user._id);

    if (!user) {
      res.status(404).json({ message: "Người dùng không tồn tại" });
      return;
    }

    user.fullName = req.body.fullName || user.fullName;
    user.phone = req.body.phone || user.phone;
    user.instrument = req.body.instrument || user.instrument;

    if (req.body.email && req.body.email !== user.email) {
      const emailExists = await User.findOne({ email: req.body.email });
      if (emailExists) {
        res.status(400).json({ message: "Email này đã được sử dụng bởi tài khoản khác." });
        return;
      }
      user.email = req.body.email;
    }

    const updatedUser = await user.save();
    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : "";

    res.json({
      _id: updatedUser._id,
      fullName: updatedUser.fullName,
      username: updatedUser.username,
      email: updatedUser.email,
      phone: updatedUser.phone,
      role: updatedUser.role,
      instrument: updatedUser.instrument,
      token
    });
    
  } catch (error: any) {
    if (error?.name === 'CastError' || error?.kind === 'ObjectId') {
      res.status(404).json({ success: false, message: "Không tìm thấy người dùng (ID không hợp lệ)" });
      return;
    }
    if (error?.name === 'ValidationError') {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    res.status(500).json({ message: error.message });
  }
};

const VALID_ROLES = ['admin', 'manager', 'staff', 'lecturer', 'student', 'member', 'system', 'viewer'] as const;

const handleUserError = (res: Response, error: any): void => {
  if (error?.name === 'CastError' || error?.kind === 'ObjectId') {
    res.status(404).json({ success: false, message: "Không tìm thấy người dùng (ID không hợp lệ)" });
    return;
  }
  if (error?.name === 'ValidationError') {
    res.status(400).json({ success: false, message: error.message });
    return;
  }
  res.status(500).json({ success: false, message: error.message });
};

export const updateUserByAdmin = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Chưa xác thực" });
      return;
    }

    const { status, role, instrument, fullName, phone, isApproved, isActive } = req.body;
    const targetId = String(req.params.id || '');
    const isSelf = targetId === req.user._id.toString();

    if (role !== undefined && !VALID_ROLES.includes(role)) {
      res.status(400).json({ success: false, message: "Vai trò không hợp lệ!" });
      return;
    }

    if (isSelf) {
      if (status === 'banned' || isApproved === false) {
        res.status(400).json({ success: false, message: "Admin không thể tự khóa hoặc hủy duyệt chính mình!" });
        return;
      }
      if (role !== undefined && role !== 'admin') {
        res.status(400).json({ success: false, message: "Admin không thể tự hạ quyền của chính mình!" });
        return;
      }
    }

    const updateFields: Record<string, any> = {};
    if (status !== undefined) updateFields.status = status;
    if (role !== undefined) updateFields.role = role;
    if (instrument !== undefined) updateFields.instrument = instrument;
    if (fullName !== undefined) updateFields.fullName = fullName;
    if (phone !== undefined) updateFields.phone = phone;
    if (isApproved !== undefined) updateFields.isApproved = isApproved;
    if (isActive !== undefined) updateFields.isActive = isActive;

    const shouldRevokeToken = status === 'banned' || isApproved === false || role !== undefined;
    const mongoUpdate: Record<string, any> = { $set: updateFields };
    if (shouldRevokeToken) {
      mongoUpdate.$inc = { tokenVersion: 1 };
    }

    const query: any = User.findByIdAndUpdate(targetId, mongoUpdate, { new: true });
    const user = typeof query?.select === 'function' ? await query.select('-password') : await query;

    if (!user) {
      res.status(404).json({ success: false, message: "Không tìm thấy người dùng" });
      return;
    }

    res.json(user);
  } catch (err: any) {
    handleUserError(res, err);
  }
};

export const deleteUserByAdmin = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Chưa xác thực" });
      return;
    }

    const targetId = String(req.params.id || '');
    if (targetId === req.user._id.toString()) {
      res.status(400).json({ success: false, message: "Admin không thể tự xóa tài khoản của chính mình!" });
      return;
    }

    const user = await User.findByIdAndDelete(targetId);
    if (!user) {
      res.status(404).json({ success: false, message: "Không tìm thấy người dùng" });
      return;
    }

    res.json({ success: true, message: 'Đã xóa thành viên' });
  } catch (err: any) {
    handleUserError(res, err);
  }
};
