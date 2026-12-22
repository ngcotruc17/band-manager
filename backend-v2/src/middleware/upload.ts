import multer, { FileFilterCallback } from 'multer';
import path from 'path';
import fs from 'fs';
import { Request } from 'express';

// Đường dẫn lưu file thống nhất anchored với backend-v2/uploads
export const uploadDir = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.resolve(__dirname, '../../uploads');

if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

export const ALLOWED_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.webm',
  '.flac'
]);

export const ALLOWED_PDF_EXTENSIONS = new Set(['.pdf']);

export function validateUploadFile(
  mimetype: string,
  originalname: string
): { allowed: boolean; ext: string; reason?: string } {
  const ext = path.extname(originalname || '').toLowerCase();
  const mime = (mimetype || '').toLowerCase();

  if (ALLOWED_PDF_EXTENSIONS.has(ext) && mime === 'application/pdf') {
    return { allowed: true, ext };
  }

  if (ALLOWED_AUDIO_EXTENSIONS.has(ext) && mime.startsWith('audio/')) {
    return { allowed: true, ext };
  }

  return {
    allowed: false,
    ext,
    reason: 'Chỉ chấp nhận file PDF (.pdf) hoặc file âm thanh hợp lệ (.mp3, .wav, .m4a, .aac, .ogg, .webm, .flac)!'
  };
}

// Cấu hình nơi lưu file
const storage = multer.diskStorage({
  destination: function (req: Request, file: Express.Multer.File, cb: (error: Error | null, destination: string) => void) {
    cb(null, uploadDir); // Lưu vào thư mục uploads được định vị chính xác
  },
  filename: function (req: Request, file: Express.Multer.File, cb: (error: Error | null, filename: string) => void) {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    const fileExtension = path.extname(file.originalname || '').toLowerCase();
    cb(null, 'file-' + uniqueSuffix + fileExtension);
  }
});

// Kiểm tra định dạng file theo cả MIME type lẫn allowlist đuôi file
const fileFilter = (req: Request, file: Express.Multer.File, cb: FileFilterCallback) => {
  const result = validateUploadFile(file.mimetype, file.originalname);
  if (result.allowed) {
    cb(null, true);
  } else {
    cb(new Error(result.reason || 'Chỉ được upload file Nhạc hoặc PDF!'));
  }
};

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: 15 * 1024 * 1024 } // 15MB DoS protection limit
});
export default upload;
