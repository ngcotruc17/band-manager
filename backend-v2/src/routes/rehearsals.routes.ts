import { Router } from 'express';
import { 
  getRehearsals, 
  createRehearsal, 
  updateAttendance, 
  deleteRehearsal, 
  generateQRToken, 
  checkin, 
  getLeaderboard,
  requestGPSBypass,
  getRehearsalById,
  rsvpRehearsal
} from '../controllers/rehearsal.controller';
import { protect, admin, canManageShows } from '../middleware/auth';

const router = Router();

// Lọc bảng xếp hạng chuyên cần (Đặt phía trên tuyến :id để tránh trùng lặp tham số)
router.get('/leaderboard', protect, getLeaderboard);

router.get('/', protect, getRehearsals);
router.post('/', protect, admin, createRehearsal);
router.get('/:id', protect, getRehearsalById);
router.post('/:id/rsvp', protect, rsvpRehearsal);
router.put('/:id/attendance', protect, admin, updateAttendance);
router.delete('/:id', protect, admin, deleteRehearsal);
router.get('/:id/qr-token', protect, canManageShows, generateQRToken);
router.post('/checkin', protect, checkin);
router.post('/:id/checkin', protect, checkin);
router.post('/:id/gps-bypass', protect, requestGPSBypass);

export default router;
