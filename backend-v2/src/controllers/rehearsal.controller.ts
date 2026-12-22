import { Response } from 'express';
import crypto from 'crypto';
import Rehearsal from '../models/Rehearsal';
import User from '../models/User';
import jwt from 'jsonwebtoken';
import { sendNewRehearsalEmail } from '../utils/sendEmail';
import { AuthenticatedRequest } from '../middleware/auth';
import { getJwtSecret } from '../config/env';
import { NotificationService } from '../services/notification.service';
import { SocketService } from '../services/socket.service';
import { calculateDistanceMeters } from '../utils/geo';

const handleRehearsalError = (res: Response, error: any, defaultMessage = "Không tìm thấy lịch tập (ID không hợp lệ)") => {
  if (error?.name === 'CastError' || error?.kind === 'ObjectId') {
    return res.status(404).json({ success: false, message: defaultMessage });
  }
  if (error?.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: error.message });
  }
  return res.status(500).json({ message: error.message });
};

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

const getVietnamDateParts = (d: Date): { year: number; month: number; day: number } => {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  return {
    year: vn.getUTCFullYear(),
    month: vn.getUTCMonth(),
    day: vn.getUTCDate()
  };
};

const buildVietnamTimestamp = (year: number, month: number, day: number, hour: number, min: number): number => {
  return Date.UTC(year, month, day, hour, min, 0, 0) - VN_OFFSET_MS;
};

const VALID_ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused', 'pending'] as const;
type AttendanceStatus = typeof VALID_ATTENDANCE_STATUSES[number];

const computeServerAttendanceFine = (status: AttendanceStatus): number => {
  if (status === 'late') return 50000;
  if (status === 'absent') return 100000;
  return 0;
};

const canViewManagerFields = (role?: string): boolean => {
  return role === 'admin' || role === 'manager' || role === 'staff';
};

/**
 * Pure helper function to determine if a rehearsal date/time is in the past.
 * Evaluates in Asia/Ho_Chi_Minh (UTC+7).
 * If time range is given (e.g. "19:00 - 21:00"), the end time is used.
 * If single time is given (e.g. "19:00"), 2 hours after start time is used.
 * Defaults to 23:59:00 if no time is provided.
 */
export const isRehearsalPast = (rehearsalDate: Date | string, rehearsalTime?: string): boolean => {
  if (!rehearsalDate) return false;
  const d = new Date(rehearsalDate);
  if (isNaN(d.getTime())) return false;

  const timeStr = typeof rehearsalTime === 'string' ? rehearsalTime.trim() : String(rehearsalTime || "").trim();
  let endHour = 23;
  let endMin = 59;
  let dayOffset = 0;

  if (timeStr.includes('-')) {
    const parts = timeStr.split('-');
    const [startH] = parts[0].trim().split(':').map(Number);
    const [h, m] = parts[1].trim().split(':').map(Number);
    if (!isNaN(h) && !isNaN(m)) {
      endHour = h;
      endMin = m;
      // If end hour is less than start hour or end is 00:00 (overnight session), advance date by 1 day
      if (!isNaN(startH) && (endHour < startH || (endHour === 0 && endMin === 0))) {
        dayOffset = 1;
      }
    }
  } else if (timeStr.includes(':')) {
    const [h, m] = timeStr.split(':').map(Number);
    if (!isNaN(h) && !isNaN(m)) {
      // If only start time given, rehearsal is considered ended 2 hours after start
      const calculatedEnd = h + 2;
      endHour = calculatedEnd % 24;
      endMin = m;
      if (calculatedEnd >= 24) {
        dayOffset = 1;
      }
    }
  }

  const { year, month, day } = getVietnamDateParts(d);
  const endTimestamp = buildVietnamTimestamp(year, month, day, endHour, endMin) + dayOffset * 24 * 60 * 60 * 1000;

  return Date.now() > endTimestamp;
};

export const getRehearsals = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const isManager = canViewManagerFields(req.user?.role);
    const userSelect = isManager
      ? '_id fullName email instrument avatar role phone'
      : '_id fullName instrument avatar role';

    const allUsers = await User.find({ isApproved: true, status: { $ne: 'banned' } }).select(userSelect);
    const dbRehearsals = await Rehearsal.find()
      .populate('responses.user', userSelect)
      .sort({ date: -1 })
      .lean();

    const rehearsals = dbRehearsals.map(rehearsal => {
      const currentAttendance = rehearsal.attendance || [];
      
      const mergedAttendance = allUsers.map(user => {
        const existingRecord = currentAttendance.find(a => {
          const uid = a.user ? ((a.user as any)._id || a.user).toString() : '';
          return uid === user._id.toString();
        });

        if (existingRecord) {
          return { ...existingRecord, user: existingRecord.user && (existingRecord.user as any).fullName ? existingRecord.user : user };
        } else {
          return {
            user: user,
            status: 'pending',
            fine: 0
          };
        }
      });

      const isPast = isRehearsalPast(rehearsal.date, rehearsal.time);
      const { qrToken, ...restRehearsal } = rehearsal as any;
      const baseRehearsal = isManager ? { ...rehearsal } : restRehearsal;

      return { 
        ...baseRehearsal, 
        attendance: mergedAttendance,
        isPast 
      };
    });

    res.json(rehearsals);
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};

export const createRehearsal = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { date, time, location, content } = req.body;
    
    const users = await User.find({ isApproved: true, status: { $ne: 'banned' } });
    const attendanceList = users.map(u => ({
      user: u._id,
      status: 'pending',
      fine: 0
    }));

    const newRehearsal = new Rehearsal({
      date, time, location, content,
      attendance: attendanceList
    });

    await newRehearsal.save();
    sendNewRehearsalEmail(newRehearsal).catch(err => console.error("Lỗi gửi mail lịch tập mới:", err));

    const dateStr = new Date(newRehearsal.date).toLocaleDateString('vi-VN');
    try {
      await NotificationService.notifyAllMembers({
        message: `Lịch tập ráp mới: Ngày ${dateStr} (${newRehearsal.time}) tại ${newRehearsal.location}. Vui lòng xác nhận tham gia (RSVP)!`,
        link: `/rehearsals`,
        type: 'info',
        sender: req.user?.fullName || 'Ban Quản Trị'
      });
    } catch (err) {
      console.error("Lỗi gửi thông báo lịch tập:", err);
    }

    res.status(201).json(newRehearsal);
  } catch (error: any) {
    handleRehearsalError(res, error, "Không thể tạo lịch tập do dữ liệu không hợp lệ");
  }
};

export const getRehearsalById = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const isManager = canViewManagerFields(req.user?.role);
    const userSelect = isManager
      ? '_id fullName email instrument avatar role phone'
      : '_id fullName instrument avatar role';

    let query: any = Rehearsal.findById(req.params.id);
    if (typeof query.populate === 'function') {
      query = query.populate('attendance.user', userSelect);
    }
    if (typeof query.populate === 'function') {
      query = query.populate('responses.user', userSelect);
    }
    if (typeof query.lean === 'function') {
      query = query.lean();
    }
    const rehearsal = await query;

    if (!rehearsal) {
      res.status(404).json({ success: false, message: "Không tìm thấy lịch tập" });
      return;
    }

    const isPast = isRehearsalPast(rehearsal.date, rehearsal.time);
    const plainRehearsal = rehearsal.toObject ? rehearsal.toObject() : { ...rehearsal };
    if (!isManager) {
      delete plainRehearsal.qrToken;
    }

    res.json({
      ...plainRehearsal,
      isPast
    });
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};

export const rsvpRehearsal = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { status, note } = req.body;
    const validStatuses = ['going', 'busy', 'none'];
    if (!status || !validStatuses.includes(status)) {
      res.status(400).json({
        success: false,
        message: "Trạng thái phản hồi không hợp lệ (chỉ chấp nhận: going, busy, none)"
      });
      return;
    }

    if (note !== undefined && (typeof note !== 'string' || note.length > 500)) {
      res.status(400).json({
        success: false,
        message: "Ghi chú phản hồi không hợp lệ (phải là chuỗi tối đa 500 ký tự)"
      });
      return;
    }

    if (!req.user) {
      res.status(401).json({ success: false, message: "Chưa xác thực" });
      return;
    }

    const rehearsal = await Rehearsal.findById(req.params.id);
    if (!rehearsal) {
      res.status(404).json({ success: false, message: "Không tìm thấy lịch tập" });
      return;
    }

    if (isRehearsalPast(rehearsal.date, rehearsal.time)) {
      res.status(400).json({
        success: false,
        message: "Buổi tập đã kết thúc, không thể thay đổi phản hồi tham gia"
      });
      return;
    }

    const sanitizedNote = status === 'none' ? '' : (typeof note === 'string' ? note.trim() : '');
    const now = new Date();
    const userIdStr = req.user._id.toString();

    if (!rehearsal.responses) {
      rehearsal.responses = [];
    }

    const existingIndex = rehearsal.responses.findIndex(
      (r: any) => r.user && ((r.user as any)._id || r.user).toString() === userIdStr
    );

    if (existingIndex > -1) {
      rehearsal.responses[existingIndex].status = status;
      rehearsal.responses[existingIndex].note = sanitizedNote;
      rehearsal.responses[existingIndex].updatedAt = now;
    } else {
      rehearsal.responses.push({
        user: req.user._id,
        status,
        note: sanitizedNote,
        updatedAt: now
      } as any);
    }

    const isMongooseDoc = typeof (rehearsal as any).markModified === 'function';
    let responseData: any = rehearsal;

    if (isMongooseDoc) {
      // Atomic update in MongoDB to prevent read-modify-write lost updates on concurrent RSVPs
      let updated = await Rehearsal.findOneAndUpdate(
        { _id: rehearsal._id, 'responses.user': req.user._id },
        {
          $set: {
            'responses.$.status': status,
            'responses.$.note': sanitizedNote,
            'responses.$.updatedAt': now
          }
        },
        { new: true }
      ).populate('responses.user', '_id fullName instrument avatar role');

      if (!updated) {
        updated = await Rehearsal.findOneAndUpdate(
          { _id: rehearsal._id, 'responses.user': { $ne: req.user._id } },
          {
            $push: {
              responses: {
                user: req.user._id,
                status,
                note: sanitizedNote,
                updatedAt: now
              }
            }
          },
          { new: true }
        ).populate('responses.user', '_id fullName instrument avatar role');
      }

      if (!updated) {
        updated = await Rehearsal.findOneAndUpdate(
          { _id: rehearsal._id, 'responses.user': req.user._id },
          {
            $set: {
              'responses.$.status': status,
              'responses.$.note': sanitizedNote,
              'responses.$.updatedAt': now
            }
          },
          { new: true }
        ).populate('responses.user', '_id fullName instrument avatar role');
      }

      if (updated) {
        responseData = updated;
      }
    } else {
      await rehearsal.save();
      if (typeof (rehearsal as any).populate === 'function') {
        try {
          await rehearsal.populate('responses.user', '_id fullName instrument avatar role');
        } catch {
          // Safe in mock environments
        }
      }
    }

    res.status(200).json({
      success: true,
      message: "Cập nhật phản hồi tham gia thành công",
      data: responseData
    });
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};

export const updateAttendance = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { attendance } = req.body;
    if (!Array.isArray(attendance)) {
      res.status(400).json({ success: false, message: "Dữ liệu điểm danh không hợp lệ (attendance phải là mảng)" });
      return;
    }

    for (const entry of attendance) {
      const uid = entry?.user?._id || entry?.user;
      if (!uid || !entry?.status || !VALID_ATTENDANCE_STATUSES.includes(entry.status)) {
        res.status(400).json({
          success: false,
          message: "Trạng thái điểm danh không hợp lệ (chỉ chấp nhận: present, late, absent, excused, pending)"
        });
        return;
      }
    }

    const rehearsal = await Rehearsal.findById(req.params.id);
    
    if (!rehearsal) {
      res.status(404).json({ message: "Không tìm thấy lịch tập" });
      return;
    }

    if (isRehearsalPast(rehearsal.date, rehearsal.time)) {
      res.status(400).json({ success: false, message: "Buổi tập đã kết thúc, không thể chỉnh sửa sổ điểm danh" });
      return;
    }

    const existingAttendance = rehearsal.attendance || [];
    const sanitizedAttendance = attendance.map((entry: any) => {
      const uid = (entry.user?._id || entry.user).toString();
      const existingRecord = existingAttendance.find(
        (a: any) => a.user && ((a.user as any)._id || a.user).toString() === uid
      );
      const status = entry.status as AttendanceStatus;
      const fine = computeServerAttendanceFine(status);

      return {
        user: entry.user?._id || entry.user,
        status,
        fine,
        ...(existingRecord?.checkInTime ? { checkInTime: existingRecord.checkInTime } : {}),
        method: existingRecord?.method || 'manual'
      };
    });

    rehearsal.attendance = sanitizedAttendance as any;
    await rehearsal.save();
    
    res.json(rehearsal);
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};

export const deleteRehearsal = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const deleted = await Rehearsal.findByIdAndDelete(req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Không tìm thấy lịch tập" });
      return;
    }
    res.json({ message: "Đã xóa lịch tập" });
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};

export const generateQRToken = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const rehearsal = await Rehearsal.findById(req.params.id);
    if (!rehearsal) {
      res.status(404).json({ message: "Không tìm thấy lịch tập" });
      return;
    }

    if (isRehearsalPast(rehearsal.date, rehearsal.time)) {
      res.status(400).json({ success: false, message: "Buổi tập đã kết thúc, không thể tạo mã QR điểm danh" });
      return;
    }

    // ⚡ Mã token điểm danh rút gọn: 8 ký tự Hex/Alphanumeric ngẫu nhiên (chống nhìn trộm, dễ sao chép/nhập tay)
    const shortToken = crypto.randomBytes(4).toString('hex').toUpperCase();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 phút hiệu lực

    rehearsal.qrToken = {
      token: shortToken,
      expiresAt
    };
    await rehearsal.save();

    res.json({
      token: shortToken,
      expiresAt,
      rehearsalId: rehearsal._id
    });
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};

export const checkin = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { token, coords, rehearsalId } = req.body;
    const safeToken = typeof token === 'string' ? token.trim() : String(token || "").trim();

    if (!safeToken) {
      res.status(400).json({ message: "Thiếu mã check-in token" });
      return;
    }

    if (!req.user) {
      res.status(401).json({ message: "Chưa xác thực" });
      return;
    }

    const targetId = req.params.id || rehearsalId;
    let rehearsal;

    if (targetId) {
      rehearsal = await Rehearsal.findById(targetId);
    } else {
      // ⚡ Tự động định vị buổi tập dựa trên mã token rút gọn đang có hiệu lực
      const cleanToken = safeToken.toUpperCase();
      rehearsal = await Rehearsal.findOne({
        'qrToken.token': cleanToken,
        'qrToken.expiresAt': { $gt: new Date() }
      });
    }

    if (!rehearsal) {
      res.status(404).json({ message: "Không tìm thấy lịch tập hoặc mã điểm danh không hợp lệ/đã hết hạn" });
      return;
    }

    if (isRehearsalPast(rehearsal.date, rehearsal.time)) {
      res.status(400).json({ success: false, message: "Buổi tập đã kết thúc, không thể điểm danh" });
      return;
    }

    const trimmedToken = safeToken;
    let isTokenValid = false;

    // 1. Kiểm tra mã token rút gọn lưu trong buổi tập
    if (rehearsal.qrToken && rehearsal.qrToken.token) {
      const isMatch = rehearsal.qrToken.token.toUpperCase() === trimmedToken.toUpperCase();
      const isNotExpired = new Date(rehearsal.qrToken.expiresAt).getTime() > Date.now();
      if (isMatch && isNotExpired) {
        isTokenValid = true;
      }
    }

    // 2. Kiểm tra token JWT (hỗ trợ backward compatibility và unit test)
    if (!isTokenValid && trimmedToken.includes('.')) {
      try {
        const decoded: any = jwt.verify(trimmedToken, getJwtSecret());
        if (decoded.rehearsalId === rehearsal._id.toString()) {
          isTokenValid = true;
        } else {
          res.status(400).json({ message: "Mã QR không trùng khớp với buổi tập này" });
          return;
        }
      } catch (err) {
        res.status(400).json({ success: false, message: "Mã QR đã hết hạn hoặc không hợp lệ. Vui lòng quét lại!" });
        return;
      }
    }

    if (!isTokenValid) {
      res.status(400).json({ success: false, message: "Mã điểm danh đã hết hạn hoặc không hợp lệ. Vui lòng quét lại!" });
      return;
    }

    // 📍 Kiểm tra khoảng cách GPS nếu phòng tập có thiết lập toạ độ
    if (
      rehearsal.gpsLocation &&
      typeof rehearsal.gpsLocation.latitude === 'number' &&
      typeof rehearsal.gpsLocation.longitude === 'number'
    ) {
      if (
        !coords ||
        typeof coords.latitude !== 'number' ||
        typeof coords.longitude !== 'number'
      ) {
        res.status(400).json({
          success: false,
          message: "Buổi tập yêu cầu xác thực vị trí GPS. Vui lòng bật định vị trên thiết bị hoặc gửi yêu cầu duyệt thủ công (GPS Bypass)."
        });
        return;
      }

      const allowedRadius = rehearsal.gpsLocation.radius || 30;
      const distance = calculateDistanceMeters(
        rehearsal.gpsLocation.latitude,
        rehearsal.gpsLocation.longitude,
        coords.latitude,
        coords.longitude
      );
      if (isNaN(distance) || distance > allowedRadius) {
        res.status(400).json({
          success: false,
          message: `Vị trí điểm danh không hợp lệ. Bạn đang ở cách phòng tập ${Math.round(distance || 9999)}m (cho phép tối đa ${allowedRadius}m).`,
          distance: Math.round(distance || 9999),
          allowedRadius
        });
        return;
      }
    }

    let record = rehearsal.attendance.find(a => a.user && a.user.toString() === req.user?._id.toString());
    if (!record) {
      rehearsal.attendance.push({ user: req.user._id, status: 'pending', fine: 0 } as any);
      record = rehearsal.attendance[rehearsal.attendance.length - 1];
    }

    if (record.status !== 'pending') {
      res.status(400).json({ message: "Bạn đã được điểm danh trước đó rồi!" });
      return;
    }

    let isLate = false;
    try {
      const timeStr = rehearsal.time || "";
      const startTimePart = timeStr.split('-')[0].trim(); // VD: "19:00"
      const [startHour, startMin] = startTimePart.split(':').map(Number);

      if (!isNaN(startHour) && !isNaN(startMin)) {
        const rehearsalDate = new Date(rehearsal.date);
        if (!isNaN(rehearsalDate.getTime())) {
          const { year, month, day } = getVietnamDateParts(rehearsalDate);
          const startTimestamp = buildVietnamTimestamp(year, month, day, startHour, startMin);
          const diffMs = Date.now() - startTimestamp;

          // Cho phép trễ tối đa 15 phút
          if (diffMs > 15 * 60 * 1000) {
            isLate = true;
          }
        }
      }
    } catch (e) {
      console.error("Lỗi parse thời gian tập:", e);
    }

    record.status = isLate ? 'late' : 'present';
    record.checkInTime = new Date();
    record.method = 'qr';
    if (isLate) {
      record.fine = 50000; // Phạt đi trễ 50k
    } else {
      record.fine = 0;
    }

    await rehearsal.save();

    res.json({
      message: isLate ? "Điểm danh thành công! Bạn đi trễ và bị phạt 50.000đ" : "Điểm danh thành công! Bạn đi tập đúng giờ.",
      status: record.status,
      fine: record.fine
    });
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};

export const getLeaderboard = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const allUsers = await User.find({ isApproved: true, status: { $ne: 'banned' } }).select('_id fullName').lean();
    const rehearsals = await Rehearsal.find().lean();

    const stats = allUsers.map(user => {
      let presentCount = 0;
      let lateCount = 0;
      let absentCount = 0;
      let totalFines = 0;

      rehearsals.forEach(rehearsal => {
        const record = (rehearsal.attendance || []).find(a => a.user && a.user.toString() === user._id.toString());
        if (record) {
          if (record.status === 'present') presentCount++;
          else if (record.status === 'late') lateCount++;
          else if (record.status === 'absent') absentCount++;
          
          totalFines += record.fine || 0;
        }
      });

      const totalActiveSessions = presentCount + lateCount + absentCount;
      const attendanceRate = totalActiveSessions > 0 
        ? Math.round((presentCount / totalActiveSessions) * 100) 
        : 100;

      return {
        userId: user._id,
        fullName: user.fullName,
        presentCount,
        lateCount,
        absentCount,
        totalFines,
        attendanceRate
      };
    });

    const attendanceLeaderboard = [...stats].sort((a, b) => b.attendanceRate - a.attendanceRate);
    const fineLeaderboard = [...stats].sort((a, b) => b.totalFines - a.totalFines);

    res.json({
      attendanceLeaderboard,
      fineLeaderboard
    });
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};

export const requestGPSBypass = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const rehearsal = await Rehearsal.findById(id);
    if (!rehearsal) {
      res.status(404).json({ message: "Không tìm thấy buổi tập" });
      return;
    }
    
    if (!req.user) {
      res.status(401).json({ message: "Chưa xác thực" });
      return;
    }

    if (isRehearsalPast(rehearsal.date, rehearsal.time)) {
      res.status(400).json({ success: false, message: "Buổi tập đã kết thúc, không thể yêu cầu duyệt GPS" });
      return;
    }

    const dateStr = new Date(rehearsal.date).toLocaleDateString('vi-VN');
    
    // Gửi thông báo đến toàn bộ Admin
    await NotificationService.notifyAdmins({
      message: `[Điểm danh GPS Bypass] Thành viên ${req.user.fullName} yêu cầu duyệt có mặt thủ công cho buổi tập ngày ${dateStr} (${rehearsal.time}) do sự cố định vị.`,
      link: `/rehearsals/${rehearsal._id}`,
      type: 'warning'
    });

    // Phát tín hiệu WebSocket cho Admin
    SocketService.broadcast('gps-bypass:requested', {
      rehearsalId: rehearsal._id,
      userId: req.user._id,
      fullName: req.user.fullName,
      time: rehearsal.time,
      date: dateStr
    });

    res.json({ message: "Yêu cầu duyệt báo danh thủ công đã được gửi tới Ban quản trị!" });
  } catch (error: any) {
    handleRehearsalError(res, error);
  }
};
