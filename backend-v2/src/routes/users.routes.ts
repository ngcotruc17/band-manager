import { Router } from 'express';
import { updateProfile, updateUserByAdmin, deleteUserByAdmin } from '../controllers/user.controller';
import { getAllUsers, adminCreateUser } from '../controllers/auth.controller';
import { protect, admin, canViewUsers } from '../middleware/auth';

const router = Router();

// Cập nhật profile (Mọi người dùng đã đăng nhập)
router.put('/profile', protect, updateProfile);

// Lấy danh sách thành viên (Admin xem đầy đủ; Giảng viên xem read-only đã ẩn PII)
router.get('/', protect, canViewUsers, getAllUsers);

// Admin tạo tài khoản thành viên mới
router.post('/', protect, admin, adminCreateUser);

// Admin chỉnh sửa thông tin / vai trò thành viên (có chống tự khóa/hạ quyền & thu hồi token)
router.put('/:id', protect, admin, updateUserByAdmin);

// Admin xóa thành viên (có chống tự xóa chính mình)
router.delete('/:id', protect, admin, deleteUserByAdmin);

export default router;
