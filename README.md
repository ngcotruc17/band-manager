# FPTU Band Manager Ecosystem (v2.0)

Hệ thống quản lý toàn diện dành cho **CLB Âm Nhạc Đại Học FPT TP.HCM (FPTU Band)**: quản lý lịch trình biểu diễn (Bookings & Shows), lịch tập ráp kèm RSVP (Rehearsals), điểm danh QR động 8 ký tự / GPS, sân khấu hợp âm thời gian thực (**Live Stand**), kho bài hát & sheet nhạc, và đối soát tài chính tự động qua Webhook ngân hàng.

## Architecture Overview

Monorepo gồm 2 ứng dụng TypeScript độc lập:

- **`frontend-v2/`** *(Web App chính)*:
  - Next.js 16.2.7 (App Router + Turbopack) + React 19 + TypeScript + Tailwind CSS v4.
  - 18 page routes (15 static + 3 dynamic: `/bookings/[id]`, `/checkin/[rehearsalId]`, `/rehearsals/[id]`).
  - **FPT Orange Theme** (`#F27024`, `#EA580C`) thích ứng PC (Floating Island Header) & Mobile (Bottom Dock).
  - Global Audio Player, QR Camera Reader (`jsqr`), Geolocation GPS, Realtime Notification Badge (`socket.io-client`).
- **`backend-v2/`** *(API & WebSocket Server chính)*:
  - Express 5.2.1 + TypeScript 5.7.3 + Mongoose 9.1.5 (MongoDB Atlas) + Socket.io 4.8.1.
  - 10 Mongoose Models, 11 Controllers, 11 Express Routers + Health Endpoint `GET /api/ping`.
  - Automated Bank Reconciliation Webhook (SePay / Casso syntax: `SHOW <ID>`, `PHAT <ID>`).
  - Email HTML tự động qua Nodemailer (`sendEmail.ts`).
- **`server.js`** *(Root Deployment Fallback)*: Entry point dự phòng tự khởi chạy hoặc build `backend-v2`.
- **`.github/workflows/ci.yml`**: CI pipeline tự động chạy Backend tests/build và Frontend lint/typecheck.

---

## Security Features

1. **Progressive Account Lockout**: 5 lần sai khóa 5 phút → 8 lần khóa 15 phút → 11 lần khóa 60 phút → từ lần 14 trở đi (mỗi 3 lần) khóa 24 giờ.
2. **Token Revocation (`tokenVersion`)**: Thu hồi ngay JWT cũ khi đổi/reset mật khẩu, ban hoặc thay đổi vai trò người dùng.
3. **Role-Based Access Control (RBAC)**: Bảo vệ chặt 8 vai trò (`admin`, `manager`, `staff`, `lecturer`, `student`, `member`, `system`, `viewer`), bao gồm `POST /api/finance` chỉ dành cho `admin` và chặn Admin tự xóa/tự khóa/tự hạ quyền chính mình.
4. **QR & PII Redaction**: Ẩn `qrToken` trên `/api/rehearsals`, `/api/rehearsals/:id` và `/api/dashboard`; ẩn `email`/`phone` của thành viên khác đối với Member thường.
5. **Upload Validation**: Kiểm tra chéo MIME type và allowlist đuôi file (`.pdf`, `.mp3`, `.wav`, `.m4a`, `.aac`, `.ogg`, `.webm`, `.flac`), lưu đường dẫn tương đối (`uploads/<filename>`).
6. **Strict Bank Webhook**: Yêu cầu `WEBHOOK_SECRET` và chống xử lý trùng lặp bằng `transactionId` unique.
7. **HTTP Hardening**: `helmet`, `express-rate-limit` (`/api/`: 300 req/15p, `/api/auth/login|register|google`: 50 req/15p), `trust proxy: 1` và CORS whitelist động.
8. **Google Sign-In (ID Token Flow)**: Xác thực trực tiếp chữ ký Google ID Token ở Backend bằng `google-auth-library`, bắt buộc `email_verified`, hỗ trợ giới hạn tên miền `GOOGLE_ALLOWED_DOMAINS`, tự liên kết `googleId` cho tài khoản cũ cùng email, tài khoản Google mới tự động ở trạng thái `pending` chờ Admin duyệt.

---

## Environment Variables (`backend-v2/.env`)

```env
NODE_ENV=production
PORT=5000
MONGO_URI=mongodb+srv://<username>:<password>@cluster.mongodb.net/band-manager
JWT_SECRET=<your_strong_random_jwt_secret>
STRICT_ENV=true
WEBHOOK_SECRET=<your_bank_webhook_secret_key>
CORS_ALLOWED_ORIGINS=http://localhost:3000,https://fptuband.vercel.app
GOOGLE_CLIENT_ID=<your_google_oauth_web_client_id>.apps.googleusercontent.com
# Tùy chọn: giới hạn domain (để trống = cho phép mọi tài khoản Google đã xác minh)
GOOGLE_ALLOWED_DOMAINS=
```

Và trong `frontend-v2/.env.local` (hoặc Vercel Environment Variables):
```env
NEXT_PUBLIC_GOOGLE_CLIENT_ID=<your_google_oauth_web_client_id>.apps.googleusercontent.com
```

> **Lưu ý Production (Render)**: Luôn cấu hình `JWT_SECRET` mạnh và `STRICT_ENV=true` để server fail-fast nếu thiếu secret. Endpoint keep-alive cho Cronjob (mỗi 10–14 phút): `GET https://band-manager-s9tm.onrender.com/api/ping`.

---

## Scripts & Commands

Từ thư mục gốc:
```bash
# Chạy server phát triển
npm run dev:backend
npm run dev:frontend

# Build
npm run build:backend
npm run build:frontend

# Kiểm thử tự động Backend (11 Suites)
npm run test:backend

# Kiểm tra Frontend Lint & Typecheck
npm --prefix frontend-v2 run lint
node frontend-v2/node_modules/typescript/bin/tsc -p frontend-v2/tsconfig.json --noEmit
```
