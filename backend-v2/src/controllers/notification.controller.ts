import { Response } from 'express';
import Notification from '../models/Notification';
import User from '../models/User';
import { sendCustomAdminEmail } from '../utils/sendEmail';
import { AuthenticatedRequest } from '../middleware/auth';
import { SocketService } from '../services/socket.service';

const CATEGORY_PREFIX_MAP: Record<string, string> = {
  urgent: '[Khẩn]',
  show: '[Show diễn]',
  rehearsal: '[Lịch tập]',
  finance: '[Tài chính]',
  general: '[Thông báo]'
};

const stripHtmlAndEmojis = (input: string): string => {
  return input
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE00}-\u{FE0F}\u{200D}\u{20E3}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
};

const handleNotificationError = (res: Response, error: any, defaultMessage = "Không tìm thấy thông báo (ID không hợp lệ)") => {
  if (error?.name === 'CastError' || error?.kind === 'ObjectId') {
    return res.status(404).json({ success: false, message: defaultMessage });
  }
  if (error?.name === 'ValidationError') {
    return res.status(400).json({ success: false, message: error.message });
  }
  return res.status(500).json({ message: error.message });
};

export const getMyNotifications = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ message: "Chưa xác thực" });
      return;
    }
    const notis = await Notification.find({ recipient: req.user._id })
      .sort({ createdAt: -1 })
      .limit(20);
    res.json(notis);
  } catch (error: any) { 
    handleNotificationError(res, error); 
  }
};

export const markAsRead = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Chưa xác thực" });
      return;
    }
    const noti = await Notification.findOneAndUpdate(
      { _id: req.params.id, recipient: req.user._id },
      { isRead: true },
      { new: true }
    );
    if (!noti) {
      res.status(404).json({ success: false, message: "Không tìm thấy thông báo" });
      return;
    }
    res.json({ success: true });
  } catch (error: any) { 
    handleNotificationError(res, error); 
  }
};

export const markAllRead = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (!req.user) {
      res.status(401).json({ message: "Chưa xác thực" });
      return;
    }
    await Notification.updateMany(
      { recipient: req.user._id, isRead: false },
      { $set: { isRead: true } }
    );
    res.json({ message: 'Đã đọc hết' });
  } catch (error: any) { 
    handleNotificationError(res, error); 
  }
};

export const sendCustomNotification = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { title, content, recipientType, category } = req.body;
    if (!title || !content || !recipientType) {
      res.status(400).json({ message: "Vui lòng điền đủ: Tiêu đề, Nội dung, Đối tượng nhận" });
      return;
    }

    const cleanTitle = stripHtmlAndEmojis(String(title));
    const plainTextContent = stripHtmlAndEmojis(String(content));
    if (!cleanTitle || !plainTextContent) {
      res.status(400).json({ message: "Vui lòng điền đủ: Tiêu đề, Nội dung, Đối tượng nhận" });
      return;
    }

    let recipients: any[] = [];
    let recipientEmails: string[] = [];

    if (recipientType === 'all') {
      const users = await User.find({ isApproved: true, status: { $ne: 'banned' } });
      recipients = users;
      recipientEmails = users.map(u => u.email).filter(email => email && email.includes('@')) as string[];
    } else {
      const user = await User.findById(recipientType);
      if (!user) {
        res.status(404).json({ message: "Không tìm thấy thành viên nhận thông báo" });
        return;
      }
      recipients = [user];
      if (user.email && user.email.includes('@')) {
        recipientEmails = [user.email];
      }
    }

    if (recipients.length === 0) {
      res.status(400).json({ message: "Không tìm thấy người nhận hợp lệ" });
      return;
    }

    const normalizedCategory = typeof category === 'string' ? category.toLowerCase().trim() : 'general';
    const prefix = CATEGORY_PREFIX_MAP[normalizedCategory] || CATEGORY_PREFIX_MAP.general;
    const snippet = `${plainTextContent.substring(0, 80)}${plainTextContent.length > 80 ? '...' : ''}`;
    const alreadyStartsWithTitle = plainTextContent.toLowerCase().startsWith(cleanTitle.toLowerCase());
    const formattedMessage = alreadyStartsWithTitle
      ? `${prefix}: ${snippet}`
      : `${prefix}: ${cleanTitle} - ${snippet}`;
    const notiType = normalizedCategory === 'urgent' ? 'warning' : 'info';

    const senderName = req.user ? req.user.fullName : 'Ban Quản Trị';
    const notis = recipients.map(u => ({
      recipient: u._id,
      sender: senderName,
      message: formattedMessage,
      link: '',
      type: notiType
    }));
    const insertedDocs = await Notification.insertMany(notis);

    const docsToEmit = Array.isArray(insertedDocs) && insertedDocs.length > 0 ? insertedDocs : notis;
    for (const doc of docsToEmit) {
      const recipientId = (doc as any).recipient?.toString?.() || String((doc as any).recipient);
      SocketService.sendToRoom(`user_${recipientId}`, 'notification:new', {
        _id: (doc as any)._id,
        recipient: (doc as any).recipient,
        sender: (doc as any).sender,
        message: (doc as any).message,
        link: (doc as any).link,
        type: (doc as any).type,
        isRead: (doc as any).isRead ?? false,
        createdAt: (doc as any).createdAt || new Date()
      });
    }

    if (recipientEmails.length > 0) {
      sendCustomAdminEmail(cleanTitle, String(content), recipientEmails).catch(err => console.error("Lỗi gửi mail tùy chỉnh:", err));
    }

    res.json({ message: "Đã gửi thông báo thành công!" });
  } catch (error: any) {
    console.error("Lỗi gửi thông báo tùy chỉnh:", error);
    handleNotificationError(res, error);
  }
};
