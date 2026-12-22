"use client";

import React, { useState, useEffect, useContext, useCallback, useMemo } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import api from "../../../services/api";
import { AuthContext } from "../../../context/AuthContext";
import { calculateFine, AttendanceStatus } from "../../../utils/fine";
import { copyTextToClipboard } from "../../../utils/clipboard";
import { isRehearsalPastClient, getSessionStatus } from "../../../utils/rehearsalTime";
import {
  Calendar,
  Clock,
  MapPin,
  ArrowLeft,
  Users,
  QrCode,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  HelpCircle,
  UserCheck,
  UserX,
  Music,
  Loader,
  Search,
  Save,
  MessageSquare,
  Lock,
  ShieldAlert,
  X
} from "lucide-react";
import toast from "react-hot-toast";

interface MemberInfo {
  _id: string;
  fullName: string;
  email?: string;
  instrument?: string;
  avatar?: string;
  role?: string;
  phone?: string;
  isApproved?: boolean;
  status?: string;
}

interface RehearsalResponseItem {
  _id?: string;
  user: MemberInfo | string;
  status: "going" | "busy" | "none";
  note?: string;
  updatedAt?: string;
}

interface RehearsalAttendanceItem {
  _id?: string;
  user: MemberInfo | string;
  status: AttendanceStatus;
  fine: number;
  checkInTime?: string;
  method?: string;
}

interface RehearsalDetail {
  _id: string;
  date: string;
  time: string;
  location: string;
  content?: string;
  attendance: RehearsalAttendanceItem[];
  responses: RehearsalResponseItem[];
  qrToken?: {
    token: string;
    expiresAt: string;
  };
  isPast?: boolean;
}

export default function RehearsalDetailPage() {
  const params = useParams();
  const id = params?.id as string;
  const { user } = useContext(AuthContext);

  const isAdmin = user?.role === "admin";
  const canGenerateQR =
    user?.role === "admin" || user?.role === "manager" || user?.role === "staff";

  // Rehearsal State
  const [rehearsal, setRehearsal] = useState<RehearsalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [allUsers, setAllUsers] = useState<MemberInfo[]>([]);

  // Roll call (Attendance) editing state
  const [editingAttendance, setEditingAttendance] = useState<RehearsalAttendanceItem[]>([]);
  const [savingAttendance, setSavingAttendance] = useState(false);
  const [attendanceSearch, setAttendanceSearch] = useState("");
  const [rsvpSearch, setRsvpSearch] = useState("");

  // QR & Token States
  const [qrToken, setQrToken] = useState("");
  const [qrLoading, setQrLoading] = useState(false);
  const [qrImageError, setQrImageError] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // RSVP Submitting States
  const [submittingRsvp, setSubmittingRsvp] = useState(false);
  const [showBusyModal, setShowBusyModal] = useState(false);
  const [busyNote, setBusyNote] = useState("");

  // Active Tab for RSVP Quân Số breakdown card selection
  const [activeRsvpTab, setActiveRsvpTab] = useState<"all" | "going" | "busy" | "unresponded">("all");
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Re-evaluate lock state periodically if session ends while page is open
  useEffect(() => {
    const timer = setInterval(() => {
      setNowTick(Date.now());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Fetch rehearsal details
  const fetchRehearsal = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get(`/rehearsals/${id}`);
      const data: RehearsalDetail = res.data;
      setRehearsal(data);

      if (data.attendance) {
        setEditingAttendance(JSON.parse(JSON.stringify(data.attendance)));
      }

      const sessionEnded = Boolean(data.isPast || isRehearsalPastClient(data.date, data.time));
      const existingToken = data.qrToken?.token;
      const existingExpiry = data.qrToken?.expiresAt ? new Date(data.qrToken.expiresAt).getTime() : 0;
      const hasValidExistingToken = Boolean(existingToken && existingExpiry > Date.now());

      if (hasValidExistingToken && existingToken) {
        setQrToken(existingToken);
        setQrImageError(false);
      } else if (canGenerateQR && !sessionEnded) {
        // Fetch a fresh token immediately if missing or expired
        api
          .get(`/rehearsals/${id}/qr-token`)
          .then((qrRes) => {
            if (qrRes.data?.token) {
              setQrToken(qrRes.data.token);
              setQrImageError(false);
            }
          })
          .catch(() => {});
      }
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      toast.error(axiosErr.response?.data?.message || "Lỗi tải thông tin buổi tập");
    } finally {
      setLoading(false);
    }
  }, [id, canGenerateQR]);

  // Fetch users roster if admin
  const fetchUsers = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api.get("/users");
      if (Array.isArray(res.data)) {
        const activeApproved = (res.data as MemberInfo[]).filter(
          (u) => u.isApproved && u.status !== "banned"
        );
        setAllUsers(activeApproved);
      }
    } catch {
      // Non-critical: attendance array already contains members
    }
  }, [isAdmin]);

  useEffect(() => {
    let isCancelled = false;
    const init = async () => {
      await Promise.resolve();
      if (isCancelled) return;
      fetchRehearsal();
      fetchUsers();
    };
    init();
    return () => {
      isCancelled = true;
    };
  }, [fetchRehearsal, fetchUsers]);

  // Generate / refresh QR Token
  const handleFetchQRToken = async () => {
    if (!id) return;
    setQrLoading(true);
    try {
      const res = await api.get(`/rehearsals/${id}/qr-token`);
      setQrToken(res.data.token);
      setQrImageError(false);
      toast.success("Đã làm mới mã QR điểm danh!");
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      toast.error(axiosErr.response?.data?.message || "Không thể tạo mã QR điểm danh");
    } finally {
      setQrLoading(false);
    }
  };

  // Determine if rehearsal is past (re-evaluated on nowTick)
  const isPast = useMemo(() => {
    if (!rehearsal) return false;
    void nowTick;
    return Boolean(rehearsal.isPast || isRehearsalPastClient(rehearsal.date, rehearsal.time));
  }, [rehearsal, nowTick]);

  // Determine session status badge
  const sessionStatus = useMemo(() => {
    if (!rehearsal) return "upcoming";
    void nowTick;
    return getSessionStatus(rehearsal.date, rehearsal.time, rehearsal.isPast);
  }, [rehearsal, nowTick]);

  // Auto-refresh token every 60s for active upcoming sessions
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (canGenerateQR && !isPast && id) {
      interval = setInterval(() => {
        api
          .get(`/rehearsals/${id}/qr-token`)
          .then((res) => {
            if (res.data?.token) {
              setQrToken(res.data.token);
              setQrImageError(false);
            }
          })
          .catch(() => {});
      }, 60000);
    }
    return () => clearInterval(interval);
  }, [canGenerateQR, isPast, id]);

  // Roster consolidation: all unique active approved members
  const memberRoster = useMemo(() => {
    const memberMap = new Map<string, MemberInfo>();

    // 1. From allUsers (already filtered to isApproved && status !== 'banned')
    allUsers.forEach((u) => {
      if (u._id && u.isApproved && u.status !== "banned") {
        memberMap.set(u._id.toString(), u);
      }
    });

    // 2. From attendance (when allUsers not fetched or member in attendance)
    (rehearsal?.attendance || []).forEach((att) => {
      if (att.user && typeof att.user === "object" && att.user._id) {
        if (att.user.status === "banned" || att.user.isApproved === false) return;
        if (allUsers.length === 0 || memberMap.has(att.user._id.toString())) {
          memberMap.set(att.user._id.toString(), att.user);
        }
      }
    });

    // 3. From responses
    (rehearsal?.responses || []).forEach((resp) => {
      if (resp.user && typeof resp.user === "object" && resp.user._id) {
        if (resp.user.status === "banned" || resp.user.isApproved === false) return;
        if (allUsers.length === 0 || memberMap.has(resp.user._id.toString())) {
          memberMap.set(resp.user._id.toString(), resp.user);
        }
      }
    });

    return Array.from(memberMap.values());
  }, [allUsers, rehearsal]);

  // RSVP Breakdown Lists
  const rsvpBreakdown = useMemo(() => {
    const responses = rehearsal?.responses || [];
    const going: { member: MemberInfo; note?: string; updatedAt?: string }[] = [];
    const busy: { member: MemberInfo; note?: string; updatedAt?: string }[] = [];
    const unresponded: MemberInfo[] = [];

    memberRoster.forEach((m) => {
      const resp = responses.find((r) => {
        const uid = typeof r.user === "object" ? r.user?._id : r.user;
        return uid?.toString() === m._id.toString();
      });

      if (!resp || resp.status === "none") {
        unresponded.push(m);
      } else if (resp.status === "going") {
        going.push({ member: m, note: resp.note, updatedAt: resp.updatedAt });
      } else if (resp.status === "busy") {
        busy.push({ member: m, note: resp.note, updatedAt: resp.updatedAt });
      }
    });

    return { going, busy, unresponded };
  }, [memberRoster, rehearsal?.responses]);

  // Current user's RSVP status
  const myResponse = useMemo(() => {
    if (!user || !rehearsal?.responses) return null;
    return rehearsal.responses.find((r) => {
      const uid = typeof r.user === "object" ? r.user?._id : r.user;
      return uid?.toString() === user._id.toString();
    });
  }, [user, rehearsal]);

  // Handle Member RSVP
  const handleRsvpSubmit = async (status: "going" | "busy" | "none", noteText?: string) => {
    if (isPast) {
      return toast.error("Buổi tập đã kết thúc, không thể thay đổi phản hồi!");
    }
    setSubmittingRsvp(true);
    try {
      const payload: { status: string; note?: string } = { status };
      if (noteText !== undefined) {
        payload.note = noteText;
      }
      await api.post(`/rehearsals/${id}/rsvp`, payload);
      toast.success(
        status === "going"
          ? "Đã xác nhận tham gia buổi tập!"
          : status === "busy"
          ? "Đã lưu phản hồi bận / vắng mặt!"
          : "Đã hủy phản hồi tham gia!"
      );
      if (showBusyModal) setShowBusyModal(false);
      setBusyNote("");
      await fetchRehearsal();
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      toast.error(axiosErr.response?.data?.message || "Lỗi cập nhật phản hồi RSVP");
    } finally {
      setSubmittingRsvp(false);
    }
  };

  // Roll Call Attendance Status Change
  const handleAttendanceChange = (
    userId: string,
    newStatus: AttendanceStatus
  ) => {
    if (isPast) return;
    setEditingAttendance((prev) => {
      const existing = prev.find((item) => {
        const uid = typeof item.user === "object" ? item.user?._id : item.user;
        return uid?.toString() === userId.toString();
      });

      const fine = calculateFine(newStatus);

      if (existing) {
        return prev.map((item) => {
          const uid = typeof item.user === "object" ? item.user?._id : item.user;
          if (uid?.toString() === userId.toString()) {
            return { ...item, status: newStatus, fine };
          }
          return item;
        });
      } else {
        const memberObj = memberRoster.find((m) => m._id.toString() === userId.toString());
        return [
          ...prev,
          {
            user: memberObj || userId,
            status: newStatus,
            fine
          }
        ];
      }
    });
  };

  // Save Roll Call
  const handleSaveAttendance = async () => {
    if (isPast) {
      return toast.error("Buổi tập đã kết thúc, không thể chỉnh sửa sổ điểm danh!");
    }
    setSavingAttendance(true);
    try {
      const payload = {
        attendance: editingAttendance.map((m) => ({
          user: typeof m.user === "object" ? m.user?._id : m.user,
          status: m.status,
          fine: m.fine
        }))
      };
      await api.put(`/rehearsals/${id}/attendance`, payload);
      toast.success("Đã lưu sổ điểm danh thực tế thành công!");
      await fetchRehearsal();
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      toast.error(axiosErr.response?.data?.message || "Lỗi lưu sổ điểm danh");
    } finally {
      setSavingAttendance(false);
    }
  };

  // Safe Clipboard copy
  const copyToClipboard = async (text: string, type: "token" | "link") => {
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      toast.error("Không thể sao chép tự động trên trình duyệt này!");
      return;
    }
    if (type === "token") {
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
      toast.success("Đã sao chép mã token 8 ký tự!");
    } else {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
      toast.success("Đã sao chép link điểm danh trực tiếp!");
    }
  };

  const checkInUrl = useMemo(() => {
    if (typeof window === "undefined" || !id || !qrToken) return "";
    return `${window.location.origin}/checkin/${id}?t=${qrToken}`;
  }, [id, qrToken]);

  // Roll call summary counters
  const attendanceStats = useMemo(() => {
    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    let pending = 0;
    let totalFine = 0;

    editingAttendance.forEach((a) => {
      if (a.status === "present") present++;
      else if (a.status === "late") late++;
      else if (a.status === "absent") absent++;
      else if (a.status === "excused") excused++;
      else pending++;

      totalFine += a.fine || 0;
    });

    return { present, late, absent, excused, pending, totalFine };
  }, [editingAttendance]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto px-4 py-24 text-center">
        <Loader className="w-10 h-10 text-orange-500 animate-spin mx-auto mb-4" />
        <p className="text-sm font-bold text-slate-600 uppercase tracking-wider">
          Đang nạp chi tiết buổi tập ráp...
        </p>
      </div>
    );
  }

  if (!rehearsal) {
    return (
      <div className="max-w-xl mx-auto px-4 py-20 text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl bg-rose-50 text-rose-500 flex items-center justify-center mx-auto">
          <AlertTriangle size={32} />
        </div>
        <h2 className="text-xl font-black text-slate-900">Không tìm thấy buổi tập</h2>
        <p className="text-sm text-slate-600">
          Buổi tập này không tồn tại hoặc đã bị xóa khỏi hệ thống.
        </p>
        <Link
          href="/rehearsals"
          className="inline-flex items-center gap-2 ui-button-primary text-xs py-2.5 px-4"
        >
          <ArrowLeft size={16} />
          <span>Quay lại danh sách</span>
        </Link>
      </div>
    );
  }

  const formattedDate = new Date(rehearsal.date).toLocaleDateString("vi-VN", {
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric"
  });

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-6 space-y-6 w-full max-w-full overflow-x-hidden">
      {/* Top Navigation */}
      <div className="flex items-center justify-between gap-3">
        <Link
          href="/rehearsals"
          className="inline-flex items-center gap-2 text-xs font-bold text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-50 border border-slate-200 px-3.5 py-2 rounded-xl transition shadow-xs"
        >
          <ArrowLeft size={15} />
          <span>Quay lại lịch tập ráp</span>
        </Link>

        {/* Live Status Pill */}
        <div>
          {sessionStatus === "past" && (
            <span className="px-3 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 shadow-xs">
              <Lock className="w-3.5 h-3.5 text-slate-500" />
              <span>Đã kết thúc</span>
            </span>
          )}
          {sessionStatus === "in_progress" && (
            <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 shadow-xs animate-pulse">
              <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
              <span>Đang diễn ra</span>
            </span>
          )}
          {sessionStatus === "upcoming" && (
            <span className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 shadow-xs">
              <Clock className="w-3.5 h-3.5 text-indigo-600" />
              <span>Sắp diễn ra</span>
            </span>
          )}
        </div>
      </div>

      {/* Past Date Lock Alert Banner (R4) */}
      {isPast && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-center gap-3 text-amber-900 text-xs sm:text-sm font-semibold shadow-xs">
          <ShieldAlert className="w-5 h-5 text-amber-600 shrink-0" />
          <div className="flex-1">
            <strong className="font-extrabold">Buổi tập đã kết thúc.</strong> Sổ
            điểm danh, phản hồi tham gia (RSVP) và mã QR đã được khóa an toàn để
            chống sửa đổi.
          </div>
        </div>
      )}

      {/* Session Header Card */}
      <div className="ui-card p-5 sm:p-7 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200 text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5">
                <Music className="w-3 h-3 text-[#F27024]" />
                <span>Chi Tiết Quản Lý Buổi Tập</span>
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              Lịch Ráp: {rehearsal.location}
            </h1>
          </div>

          {/* Quick Check-in Link Button */}
          <div className="flex items-center gap-2">
            <Link
              href={`/checkin/${rehearsal._id}${qrToken ? `?t=${qrToken}` : ""}`}
              aria-disabled={isPast}
              tabIndex={isPast ? -1 : undefined}
              onClick={(e) => {
                if (isPast) e.preventDefault();
              }}
              className={`ui-button-secondary text-xs py-2.5 px-4 flex items-center gap-2 ${
                isPast ? "opacity-50 pointer-events-none cursor-not-allowed" : ""
              }`}
            >
              <ExternalLink size={15} className="text-[#F27024]" />
              <span>Mở Trang Check-in</span>
            </Link>
          </div>
        </div>

        {/* Metadata Badges */}
        <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-indigo-50/80 border border-indigo-100 text-indigo-900 text-xs font-bold">
            <Calendar className="w-4 h-4 text-indigo-600" />
            <span>{formattedDate}</span>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-800 text-xs font-bold">
            <Clock className="w-4 h-4 text-slate-600" />
            <span>{rehearsal.time}</span>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-rose-50 text-rose-800 border border-rose-100 text-xs font-bold">
            <MapPin className="w-4 h-4 text-rose-600" />
            <span>{rehearsal.location}</span>
          </div>
        </div>

        {/* Agenda / Content */}
        {rehearsal.content && (
          <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/80 space-y-1">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
              Nội dung bài tập / Danh sách bài ráp:
            </span>
            <p className="text-xs sm:text-sm text-slate-800 font-medium whitespace-pre-wrap leading-relaxed">
              {rehearsal.content}
            </p>
          </div>
        )}
      </div>

      {/* Member RSVP Status Banner & Actions (F10 / R2) */}
      <div className="ui-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-indigo-600" />
              <span>Xác Nhận Tham Gia Của Bạn (RSVP)</span>
            </h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Báo trước để Ban Quản Trị nắm bắt quân số và sắp xếp nhạc cụ / giáo trình ráp bài.
            </p>
          </div>

          {/* Current user badge */}
          <div>
            {myResponse?.status === "going" ? (
              <span className="px-3 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-extrabold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>Bạn: Tham gia được</span>
              </span>
            ) : myResponse?.status === "busy" ? (
              <div className="text-right">
                <span className="px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-extrabold flex items-center gap-1.5 inline-flex">
                  <XCircle className="w-4 h-4 text-rose-600" />
                  <span>Bạn: Báo bận / Vắng</span>
                </span>
                {myResponse.note && (
                  <span className="text-[11px] text-slate-500 block mt-1 italic">
                    Lý do: &quot;{myResponse.note}&quot;
                  </span>
                )}
              </div>
            ) : (
              <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 text-xs font-extrabold flex items-center gap-1.5">
                <HelpCircle className="w-4 h-4 text-slate-400" />
                <span>Bạn: Chưa xác nhận</span>
              </span>
            )}
          </div>
        </div>

        {/* RSVP Buttons */}
        <div
          className={`flex flex-wrap items-center gap-2.5 ${
            isPast ? "opacity-50 pointer-events-none" : ""
          }`}
        >
          <button
            type="button"
            disabled={submittingRsvp || isPast}
            onClick={() => handleRsvpSubmit("going")}
            className={`px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-2 transition cursor-pointer ${
              myResponse?.status === "going"
                ? "bg-emerald-600 text-white shadow-xs"
                : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
            }`}
          >
            <CheckCircle2 size={16} />
            <span>Tham Gia Được</span>
          </button>

          <button
            type="button"
            disabled={submittingRsvp || isPast}
            onClick={() => {
              setBusyNote(myResponse?.status === "busy" ? myResponse.note || "" : "");
              setShowBusyModal(true);
            }}
            className={`px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-2 transition cursor-pointer ${
              myResponse?.status === "busy"
                ? "bg-rose-600 text-white shadow-xs"
                : "bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200"
            }`}
          >
            <XCircle size={16} />
            <span>Bận / Không Tham Gia</span>
          </button>

          {myResponse && myResponse.status !== "none" && (
            <button
              type="button"
              disabled={submittingRsvp || isPast}
              onClick={() => handleRsvpSubmit("none")}
              className="px-3.5 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 transition cursor-pointer"
            >
              <span>Hủy Phản Hồi</span>
            </button>
          )}

          {submittingRsvp && (
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Loader className="w-3.5 h-3.5 animate-spin" />
              <span>Đang lưu...</span>
            </span>
          )}
        </div>
      </div>

      {/* RSVP Quân Số Breakdown Cards (F8 / R3) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-5 h-5 text-indigo-600" />
            <h2 className="text-base sm:text-lg font-black text-slate-900">
              Thống Kê Quân Số & Phản Hồi RSVP
            </h2>
          </div>
          <span className="text-xs font-bold text-slate-500">
            Tổng cộng: {memberRoster.length} thành viên
          </span>
        </div>

        {/* 4 Metric Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {/* 1. Tổng Quân Số */}
          <button
            type="button"
            onClick={() => setActiveRsvpTab("all")}
            className={`p-4 sm:p-5 rounded-2xl text-left transition border shadow-xs cursor-pointer ${
              activeRsvpTab === "all"
                ? "bg-slate-900 text-white border-slate-900 ring-2 ring-slate-900/20"
                : "bg-white hover:bg-slate-50 border-slate-200 text-slate-900"
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span
                className={`text-[11px] font-extrabold uppercase tracking-wider ${
                  activeRsvpTab === "all" ? "text-slate-300" : "text-slate-500"
                }`}
              >
                Tổng Quân Số
              </span>
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                  activeRsvpTab === "all"
                    ? "bg-slate-800 text-white"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                <Users size={16} />
              </div>
            </div>
            <div className="text-2xl sm:text-3xl font-black">{memberRoster.length}</div>
            <p
              className={`text-[11px] font-medium mt-1 ${
                activeRsvpTab === "all" ? "text-slate-300" : "text-slate-500"
              }`}
            >
              Toàn bộ thành viên band
            </p>
          </button>

          {/* 2. Tham Gia Được (Going) */}
          <button
            type="button"
            onClick={() => setActiveRsvpTab("going")}
            className={`p-4 sm:p-5 rounded-2xl text-left transition border shadow-xs cursor-pointer ${
              activeRsvpTab === "going"
                ? "bg-emerald-700 text-white border-emerald-700 ring-2 ring-emerald-500/30"
                : "bg-white hover:bg-emerald-50/50 border-slate-200 text-slate-900"
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span
                className={`text-[11px] font-extrabold uppercase tracking-wider ${
                  activeRsvpTab === "going" ? "text-emerald-100" : "text-emerald-600"
                }`}
              >
                Tham Gia Được
              </span>
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                  activeRsvpTab === "going"
                    ? "bg-emerald-800 text-white"
                    : "bg-emerald-100 text-emerald-700"
                }`}
              >
                <UserCheck size={16} />
              </div>
            </div>
            <div
              className={`text-2xl sm:text-3xl font-black ${
                activeRsvpTab === "going" ? "text-white" : "text-emerald-600"
              }`}
            >
              {rsvpBreakdown.going.length}
            </div>
            <p
              className={`text-[11px] font-medium mt-1 ${
                activeRsvpTab === "going" ? "text-emerald-100" : "text-slate-500"
              }`}
            >
              {memberRoster.length > 0
                ? `${Math.round((rsvpBreakdown.going.length / memberRoster.length) * 100)}% quân số`
                : "0%"}
            </p>
          </button>

          {/* 3. Bận / Không Tham Gia (Busy) */}
          <button
            type="button"
            onClick={() => setActiveRsvpTab("busy")}
            className={`p-4 sm:p-5 rounded-2xl text-left transition border shadow-xs cursor-pointer ${
              activeRsvpTab === "busy"
                ? "bg-rose-700 text-white border-rose-700 ring-2 ring-rose-500/30"
                : "bg-white hover:bg-rose-50/50 border-slate-200 text-slate-900"
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span
                className={`text-[11px] font-extrabold uppercase tracking-wider ${
                  activeRsvpTab === "busy" ? "text-rose-100" : "text-rose-600"
                }`}
              >
                Bận / Không Đi
              </span>
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                  activeRsvpTab === "busy"
                    ? "bg-rose-800 text-white"
                    : "bg-rose-100 text-rose-700"
                }`}
              >
                <UserX size={16} />
              </div>
            </div>
            <div
              className={`text-2xl sm:text-3xl font-black ${
                activeRsvpTab === "busy" ? "text-white" : "text-rose-600"
              }`}
            >
              {rsvpBreakdown.busy.length}
            </div>
            <p
              className={`text-[11px] font-medium mt-1 ${
                activeRsvpTab === "busy" ? "text-rose-100" : "text-slate-500"
              }`}
            >
              Có lý do báo vắng
            </p>
          </button>

          {/* 4. Chưa Phản Hồi */}
          <button
            type="button"
            onClick={() => setActiveRsvpTab("unresponded")}
            className={`p-4 sm:p-5 rounded-2xl text-left transition border shadow-xs cursor-pointer ${
              activeRsvpTab === "unresponded"
                ? "bg-amber-600 text-white border-amber-600 ring-2 ring-amber-500/30"
                : "bg-white hover:bg-amber-50/50 border-slate-200 text-slate-900"
            }`}
          >
            <div className="flex items-center justify-between mb-2">
              <span
                className={`text-[11px] font-extrabold uppercase tracking-wider ${
                  activeRsvpTab === "unresponded" ? "text-amber-100" : "text-amber-600"
                }`}
              >
                Chưa Phản Hồi
              </span>
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                  activeRsvpTab === "unresponded"
                    ? "bg-amber-700 text-white"
                    : "bg-amber-100 text-amber-700"
                }`}
              >
                <HelpCircle size={16} />
              </div>
            </div>
            <div
              className={`text-2xl sm:text-3xl font-black ${
                activeRsvpTab === "unresponded" ? "text-white" : "text-amber-600"
              }`}
            >
              {rsvpBreakdown.unresponded.length}
            </div>
            <p
              className={`text-[11px] font-medium mt-1 ${
                activeRsvpTab === "unresponded" ? "text-amber-100" : "text-slate-500"
              }`}
            >
              Chưa bấm xác nhận
            </p>
          </button>
        </div>

        {/* Detailed Breakdown List based on active tab */}
        <div className="ui-card p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
            <h4 className="text-xs font-black uppercase tracking-wider text-slate-800">
              {activeRsvpTab === "all" && "Toàn Bộ Danh Sách Thành Viên & Trạng Thái RSVP"}
              {activeRsvpTab === "going" && `Danh Sách Đi Được (${rsvpBreakdown.going.length})`}
              {activeRsvpTab === "busy" && `Danh Sách Báo Bận & Lý Do (${rsvpBreakdown.busy.length})`}
              {activeRsvpTab === "unresponded" &&
                `Danh Sách Chưa Xác Nhận RSVP (${rsvpBreakdown.unresponded.length})`}
            </h4>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Lọc thành viên theo tên, nhạc cụ..."
                value={rsvpSearch}
                onChange={(e) => setRsvpSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 focus:bg-white text-xs font-medium focus:ring-2 ring-orange-500 outline-none transition"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {activeRsvpTab === "all" &&
              memberRoster
                .filter(
                  (m) =>
                    !rsvpSearch.trim() ||
                    m.fullName?.toLowerCase().includes(rsvpSearch.toLowerCase()) ||
                    m.instrument?.toLowerCase().includes(rsvpSearch.toLowerCase())
                )
                .map((m) => {
                const isGoing = rsvpBreakdown.going.find((g) => g.member._id === m._id);
                const isBusy = rsvpBreakdown.busy.find((b) => b.member._id === m._id);

                return (
                  <div
                    key={m._id}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center font-bold text-xs shrink-0">
                        {m.fullName?.charAt(0)?.toUpperCase() || "U"}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {m.fullName}
                        </div>
                        {m.instrument && (
                          <div className="text-[10px] font-semibold text-slate-500 truncate">
                            {m.instrument}
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      {isGoing ? (
                        <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-extrabold shrink-0">
                          Tham gia
                        </span>
                      ) : isBusy ? (
                        <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-extrabold shrink-0">
                          Bận
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded-md bg-slate-200 text-slate-600 text-[10px] font-bold shrink-0">
                          Chưa RSVP
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}

            {activeRsvpTab === "going" &&
              (() => {
                const filtered = rsvpBreakdown.going.filter(
                  ({ member }) =>
                    !rsvpSearch.trim() ||
                    member.fullName?.toLowerCase().includes(rsvpSearch.toLowerCase()) ||
                    member.instrument?.toLowerCase().includes(rsvpSearch.toLowerCase())
                );
                return filtered.length === 0 ? (
                <div className="col-span-full py-8 text-center text-xs text-slate-400">
                  Chưa có thành viên nào phù hợp bộ lọc.
                </div>
              ) : (
                filtered.map(({ member }) => (
                  <div
                    key={member._id}
                    className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200/60 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-emerald-200 text-emerald-800 flex items-center justify-center font-bold text-xs shrink-0">
                        {member.fullName?.charAt(0)?.toUpperCase() || "U"}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {member.fullName}
                        </div>
                        {member.instrument && (
                          <div className="text-[10px] font-semibold text-emerald-700 truncate">
                            {member.instrument}
                          </div>
                        )}
                      </div>
                    </div>
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  </div>
                ))
              );
              })()}

            {activeRsvpTab === "busy" &&
              (() => {
                const filtered = rsvpBreakdown.busy.filter(
                  ({ member }) =>
                    !rsvpSearch.trim() ||
                    member.fullName?.toLowerCase().includes(rsvpSearch.toLowerCase()) ||
                    member.instrument?.toLowerCase().includes(rsvpSearch.toLowerCase())
                );
                return filtered.length === 0 ? (
                <div className="col-span-full py-8 text-center text-xs text-slate-400">
                  Không có thành viên nào báo bận phù hợp bộ lọc.
                </div>
              ) : (
                filtered.map(({ member, note }) => (
                  <div
                    key={member._id}
                    className="p-3 rounded-xl bg-rose-50/50 border border-rose-200/60 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-full bg-rose-200 text-rose-800 flex items-center justify-center font-bold text-xs shrink-0">
                          {member.fullName?.charAt(0)?.toUpperCase() || "U"}
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {member.fullName}
                          </div>
                          {member.instrument && (
                            <div className="text-[10px] font-semibold text-rose-700 truncate">
                              {member.instrument}
                            </div>
                          )}
                        </div>
                      </div>
                      <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    </div>
                    {note ? (
                      <p className="text-[11px] text-slate-700 bg-white/80 p-2 rounded-lg border border-rose-100 font-medium italic">
                        &quot;{note}&quot;
                      </p>
                    ) : (
                      <p className="text-[10px] text-slate-400 italic">Không để lại lý do</p>
                    )}
                  </div>
                ))
              );
              })()}

            {activeRsvpTab === "unresponded" &&
              (() => {
                const filtered = rsvpBreakdown.unresponded.filter(
                  (member) =>
                    !rsvpSearch.trim() ||
                    member.fullName?.toLowerCase().includes(rsvpSearch.toLowerCase()) ||
                    member.instrument?.toLowerCase().includes(rsvpSearch.toLowerCase())
                );
                return filtered.length === 0 ? (
                <div className="col-span-full py-8 text-center text-xs text-slate-400">
                  Không có thành viên nào chờ phản hồi phù hợp bộ lọc!
                </div>
              ) : (
                filtered.map((member) => (
                  <div
                    key={member._id}
                    className="p-3 rounded-xl bg-amber-50/40 border border-amber-200/60 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-amber-200 text-amber-800 flex items-center justify-center font-bold text-xs shrink-0">
                        {member.fullName?.charAt(0)?.toUpperCase() || "U"}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {member.fullName}
                        </div>
                        {member.instrument && (
                          <div className="text-[10px] font-semibold text-amber-700 truncate">
                            {member.instrument}
                          </div>
                        )}
                      </div>
                    </div>
                    <span className="text-[10px] text-amber-700 font-bold bg-amber-100 px-2 py-0.5 rounded">
                      Chờ phản hồi
                    </span>
                  </div>
                ))
              );
              })()}
          </div>
        </div>
      </div>

      {/* Dynamic QR Code & 8-Character Token Box (F9 / R3) */}
      {canGenerateQR && (
        <div
          className={`ui-card p-5 sm:p-7 space-y-5 ${
            isPast ? "opacity-60 pointer-events-none" : ""
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-2">
                <QrCode className="w-5 h-5 text-indigo-600" />
                <h3 className="text-base sm:text-lg font-black text-slate-900">
                  Mã QR & Token Điểm Danh Động
                </h3>
              </div>
              <p className="text-xs text-slate-500 font-medium mt-0.5">
                Mã QR động tự động làm mới mỗi 60s. Thành viên quét mã hoặc nhập 8 ký tự
                để điểm danh có mặt.
              </p>
            </div>

            <button
              type="button"
              disabled={qrLoading || isPast}
              onClick={handleFetchQRToken}
              className="ui-button-secondary text-xs py-2 px-3.5 flex items-center gap-2 self-start sm:self-auto cursor-pointer"
            >
              <RefreshCw size={14} className={qrLoading ? "animate-spin" : ""} />
              <span>{qrLoading ? "Đang tạo..." : "Tạo Mã QR Mới"}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
            {/* QR Image Box */}
            <div className="md:col-span-5 flex flex-col items-center justify-center">
              <div className="p-4 bg-slate-900 rounded-3xl shadow-xl flex flex-col items-center justify-center space-y-2">
                <div className="w-48 h-48 sm:w-52 sm:h-52 bg-white p-2.5 rounded-2xl flex items-center justify-center overflow-hidden">
                  {qrLoading ? (
                    <Loader className="w-10 h-10 text-indigo-600 animate-spin" />
                  ) : checkInUrl && !qrImageError ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(
                        checkInUrl
                      )}`}
                      alt="Check-in QR Code"
                      onError={() => setQrImageError(true)}
                      className="w-full h-full object-contain"
                    />
                  ) : checkInUrl && qrImageError ? (
                    <div className="text-center p-3 text-xs text-slate-600 font-bold space-y-1">
                      <QrCode className="w-8 h-8 text-slate-400 mx-auto" />
                      <p>Không tải được ảnh QR. Dùng mã token bên cạnh hoặc link check-in.</p>
                    </div>
                  ) : (
                    <div className="text-center p-3 text-xs text-slate-400 font-medium">
                      Bấm &quot;Tạo Mã QR Mới&quot; để kích hoạt mã điểm danh
                    </div>
                  )}
                </div>
                <span className="text-[10px] text-slate-400 font-mono tracking-wider">
                  TỰ LÀM MỚI MỖI 60 GIÂY
                </span>
              </div>
            </div>

            {/* Token Info & Actions */}
            <div className="md:col-span-7 space-y-4 min-w-0">
              {/* 8-character token display */}
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
                  MÃ TOKEN RÚT GỌN (8 KÝ TỰ HEX):
                </span>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-2xl sm:text-3xl font-mono font-black text-slate-900 tracking-widest select-all">
                    {qrToken || "--------"}
                  </span>

                  <button
                    type="button"
                    disabled={!qrToken || isPast}
                    onClick={() => copyToClipboard(qrToken, "token")}
                    className="px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold text-xs flex items-center gap-1.5 transition shadow-xs cursor-pointer active:scale-95 shrink-0"
                  >
                    {copiedToken ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-600" />
                        <span className="text-emerald-600">Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>Sao chép mã</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 font-medium">
                  Thành viên không quét được QR có thể nhập mã này trực tiếp trên màn hình
                  check-in.
                </p>
              </div>

              {/* Direct check-in link copy */}
              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
                  ĐƯỜNG LINK CHECK-IN TRỰC TIẾP:
                </span>
                <div className="flex items-center gap-2 min-w-0">
                  <input
                    type="text"
                    readOnly
                    disabled={isPast}
                    tabIndex={isPast ? -1 : undefined}
                    value={checkInUrl || "Đang tải URL..."}
                    className="flex-1 min-w-0 ui-input text-xs font-mono bg-white text-slate-600 truncate"
                  />
                  <button
                    type="button"
                    disabled={!checkInUrl || isPast}
                    onClick={() => copyToClipboard(checkInUrl, "link")}
                    className="ui-button-primary text-xs py-2.5 px-4 flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedLink ? <Check size={14} /> : <ExternalLink size={14} />}
                    <span>{copiedLink ? "Đã chép link!" : "Sao Chép Link"}</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 font-medium">
                  Gửi link này vào nhóm Zalo/Messenger của ban nhạc để thành viên điểm
                  danh với 1 chạm.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sổ Điểm Danh Thực Tế - Roll Call (F8 / R3) */}
      {isAdmin && (
        <div
          className={`ui-card p-5 sm:p-7 space-y-5 ${
            isPast ? "opacity-60 pointer-events-none" : ""
          }`}
        >
          {/* Header & Save Action */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-3 border-b border-slate-100">
            <div>
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-indigo-600" />
                <h3 className="text-base sm:text-lg font-black text-slate-900">
                  Sổ Điểm Danh Thực Tế (Roll Call)
                </h3>
              </div>
              <p className="text-xs text-slate-500 font-medium mt-0.5">
                Cập nhật trạng thái có mặt, đi muộn, vắng hoặc có phép. Tiền phạt quỹ
                tự động áp dụng (Muộn: 50.000đ, Vắng: 100.000đ, Phép: 0đ).
              </p>
            </div>

            <button
              type="button"
              disabled={savingAttendance || isPast}
              onClick={handleSaveAttendance}
              className="ui-button-primary text-xs py-2.5 px-5 flex items-center gap-2 self-start sm:self-auto cursor-pointer shadow-md"
            >
              {savingAttendance ? (
                <Loader className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>Lưu Sổ Điểm Danh</span>
            </button>
          </div>

          {/* Quick Stats Banner */}
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5 p-3 rounded-2xl bg-slate-50 border border-slate-200/80 text-center">
            <div className="p-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Có mặt
              </span>
              <span className="text-lg font-black text-emerald-600">
                {attendanceStats.present}
              </span>
            </div>
            <div className="p-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Đi trễ
              </span>
              <span className="text-lg font-black text-amber-600">
                {attendanceStats.late}
              </span>
            </div>
            <div className="p-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Vắng mặt
              </span>
              <span className="text-lg font-black text-rose-600">
                {attendanceStats.absent}
              </span>
            </div>
            <div className="p-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Có phép
              </span>
              <span className="text-lg font-black text-sky-600">
                {attendanceStats.excused}
              </span>
            </div>
            <div className="p-2">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Chưa điểm danh
              </span>
              <span className="text-lg font-black text-slate-600">
                {attendanceStats.pending}
              </span>
            </div>
            <div className="p-2 col-span-2 sm:col-span-1 border-t sm:border-t-0 sm:border-l border-slate-200">
              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                Tổng quỹ phạt
              </span>
              <span className="text-sm sm:text-base font-black text-rose-600">
                {new Intl.NumberFormat("vi-VN").format(attendanceStats.totalFine)}đ
              </span>
            </div>
          </div>

          {/* Search Roll Call */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              disabled={isPast}
              tabIndex={isPast ? -1 : undefined}
              placeholder="Tìm kiếm thành viên theo tên hoặc nhạc cụ..."
              value={attendanceSearch}
              onChange={(e) => setAttendanceSearch(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs sm:text-sm font-medium focus:ring-2 ring-orange-500 outline-none transition"
            />
          </div>

          {/* Member Roll Call List */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {memberRoster
              .filter(
                (m) =>
                  m.fullName?.toLowerCase().includes(attendanceSearch.toLowerCase()) ||
                  m.instrument?.toLowerCase().includes(attendanceSearch.toLowerCase())
              )
              .map((member) => {
                const attRecord = editingAttendance.find((a) => {
                  const uid = typeof a.user === "object" ? a.user?._id : a.user;
                  return uid?.toString() === member._id.toString();
                });
                const currentStatus: AttendanceStatus = attRecord?.status || "pending";
                const currentFine = attRecord?.fine || 0;

                // Member's RSVP intention
                const rsvpRecord = rehearsal.responses?.find((r) => {
                  const uid = typeof r.user === "object" ? r.user?._id : r.user;
                  return uid?.toString() === member._id.toString();
                });

                return (
                  <div
                    key={member._id}
                    className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-xs space-y-3"
                  >
                    {/* Member Info & RSVP Badge */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-800 flex items-center justify-center font-bold text-xs shrink-0 border border-slate-200">
                          {member.fullName?.charAt(0)?.toUpperCase() || "U"}
                        </div>
                        <div className="min-w-0">
                          <span className="font-extrabold text-xs text-slate-900 block truncate">
                            {member.fullName}
                          </span>
                          <span className="text-[10px] text-slate-500 font-semibold block truncate">
                            {member.instrument || "Chưa set nhạc cụ"}
                          </span>
                        </div>
                      </div>

                      {/* RSVP Hint & Pending Marker */}
                      <div className="shrink-0 text-right flex flex-col items-end gap-1">
                        {rsvpRecord?.status === "going" ? (
                          <span className="text-[10px] font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                            RSVP: Đi
                          </span>
                        ) : rsvpRecord?.status === "busy" ? (
                          <span
                            className="text-[10px] font-extrabold text-rose-700 bg-rose-50 border border-rose-200 px-2 py-0.5 rounded-md"
                            title={rsvpRecord.note || "Báo bận"}
                          >
                            RSVP: Bận
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-md">
                            Chưa RSVP
                          </span>
                        )}
                        {currentStatus === "pending" && (
                          <span className="text-[9px] font-bold text-slate-500">
                            Chưa điểm danh
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 4-Status Segmented Selector */}
                    <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-xl text-[11px] font-bold">
                      <button
                        type="button"
                        disabled={isPast}
                        onClick={() => handleAttendanceChange(member._id, "present")}
                        className={`py-1.5 rounded-lg text-center transition cursor-pointer ${
                          currentStatus === "present"
                            ? "bg-emerald-600 text-white shadow-xs font-black"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Có mặt
                      </button>
                      <button
                        type="button"
                        disabled={isPast}
                        onClick={() => handleAttendanceChange(member._id, "late")}
                        className={`py-1.5 rounded-lg text-center transition cursor-pointer ${
                          currentStatus === "late"
                            ? "bg-amber-500 text-white shadow-xs font-black"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Đi trễ
                      </button>
                      <button
                        type="button"
                        disabled={isPast}
                        onClick={() => handleAttendanceChange(member._id, "absent")}
                        className={`py-1.5 rounded-lg text-center transition cursor-pointer ${
                          currentStatus === "absent"
                            ? "bg-rose-600 text-white shadow-xs font-black"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Vắng
                      </button>
                      <button
                        type="button"
                        disabled={isPast}
                        onClick={() => handleAttendanceChange(member._id, "excused")}
                        className={`py-1.5 rounded-lg text-center transition cursor-pointer ${
                          currentStatus === "excused"
                            ? "bg-sky-600 text-white shadow-xs font-black"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        Phép
                      </button>
                    </div>

                    {/* Fine Amount Display */}
                    {currentFine > 0 && (
                      <div className="flex items-center justify-between pt-1 border-t border-slate-100 text-[11px] font-bold text-rose-600">
                        <span>Tiền phạt trễ/vắng:</span>
                        <span>{new Intl.NumberFormat("vi-VN").format(currentFine)}đ</span>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      )}

      {/* Busy Reason Note Modal */}
      {showBusyModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-md flex items-center justify-center p-4">
          <div className="ui-card w-full max-w-md p-6 space-y-4 rounded-3xl shadow-2xl animate-scale-in">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <XCircle className="w-5 h-5 text-rose-600" />
                <h3 className="font-extrabold text-sm sm:text-base text-slate-900">
                  Báo Bận / Không Tham Gia
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowBusyModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-slate-500 font-medium">
              Vui lòng nhập lý do ngắn gọn (ví dụ: bận lịch thi cử, trùng show diễn, việc
              gia đình...) để ban quản lý nắm bắt.
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Lý do báo vắng:</label>
              <textarea
                rows={3}
                placeholder="Nhập lý do vắng mặt tại đây..."
                value={busyNote}
                onChange={(e) => setBusyNote(e.target.value)}
                className="ui-input w-full text-xs sm:text-sm resize-none"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowBusyModal(false)}
                className="ui-button-secondary flex-1 text-xs py-2.5 cursor-pointer"
              >
                Hủy Bỏ
              </button>
              <button
                type="button"
                disabled={submittingRsvp}
                onClick={() => handleRsvpSubmit("busy", busyNote)}
                className="ui-button-primary flex-1 text-xs py-2.5 bg-rose-600 hover:bg-rose-700 border-rose-600 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {submittingRsvp ? <Loader className="w-3.5 h-3.5 animate-spin" /> : null}
                <span>Xác Nhận Báo Bận</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
