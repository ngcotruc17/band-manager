"use client";

import React, { useState, useEffect, useContext } from "react";
import Link from "next/link";
import api from "../../services/api";
import { AuthContext } from "../../context/AuthContext";
import { calculateFine, AttendanceStatus } from "../../utils/fine";
import { copyTextToClipboard } from "../../utils/clipboard";
import { isRehearsalPastClient } from "../../utils/rehearsalTime";
import { 
  Calendar, Clock, MapPin, Music, Plus, 
  Users, ChevronDown, ChevronUp, Trash2, Save, 
  Loader, Camera, X, QrCode, Copy, Check,
  ExternalLink, Layers, ArrowUpDown, Search,
  Lock, CheckCircle2, XCircle, HelpCircle, UserCheck, UserX
} from "lucide-react";
import toast from "react-hot-toast";

interface AttendanceItem {
  _id: string;
  user: {
    _id: string;
    fullName: string;
    email?: string;
    instrument?: string;
  };
  status: AttendanceStatus;
  fine: number;
}

interface ResponseItem {
  _id?: string;
  user: {
    _id: string;
    fullName: string;
    email?: string;
    instrument?: string;
  } | string;
  status: "going" | "busy" | "none";
  note?: string;
  updatedAt?: string;
}

interface RehearsalItem {
  _id: string;
  date: string;
  time: string;
  location: string;
  content?: string;
  attendance: AttendanceItem[];
  responses?: ResponseItem[];
  isPast?: boolean;
}

export default function RehearsalManagerPage() {
  const { user } = useContext(AuthContext);
  const isAdmin = user?.role === "admin";
  const canGenerateQR = user?.role === "admin" || user?.role === "manager" || user?.role === "staff";
  const [rehearsals, setRehearsals] = useState<RehearsalItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest">("newest");
  const [searchTerm, setSearchTerm] = useState("");
  
  // Modals
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newForm, setNewForm] = useState({ date: "", time: "", location: "", content: "" });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [editingAttendance, setEditingAttendance] = useState<AttendanceItem[]>([]);
  const [savingAttendance, setSavingAttendance] = useState(false);

  // QR Modal States for Admin
  const [showQRModal, setShowQRModal] = useState(false);
  const [qrRehearsal, setQrRehearsal] = useState<RehearsalItem | null>(null);
  const [qrToken, setQrToken] = useState("");
  const [qrLoading, setQrLoading] = useState(false);
  const [qrImageError, setQrImageError] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  // RSVP Submitting States
  const [submittingRsvpId, setSubmittingRsvpId] = useState<string | null>(null);
  const [showRsvpModal, setShowRsvpModal] = useState(false);
  const [rsvpModalRehearsal, setRsvpModalRehearsal] = useState<RehearsalItem | null>(null);
  const [rsvpBusyNote, setRsvpBusyNote] = useState("");

  const fetchRehearsals = async () => {
    try {
      const res = await api.get("/rehearsals");
      setRehearsals(res.data || []);
    } catch {
      toast.error("Lỗi tải danh sách lịch tập ráp");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let isCancelled = false;
    const initData = async () => {
      await Promise.resolve();
      if (isCancelled) return;
      fetchRehearsals();
    };
    initData();
    return () => {
      isCancelled = true;
    };
  }, []);

  const fetchQRToken = async (rehearsalId: string, silent = false) => {
    if (!silent) setQrLoading(true);
    try {
      const res = await api.get(`/rehearsals/${rehearsalId}/qr-token`);
      setQrToken(res.data.token);
      setQrImageError(false);
    } catch {
      if (!silent) toast.error("Không thể tạo mã QR điểm danh");
    } finally {
      if (!silent) setQrLoading(false);
    }
  };

  const handleOpenQRModal = (item: RehearsalItem) => {
    const isPast = Boolean(item.isPast || isRehearsalPastClient(item.date, item.time));
    if (isPast) {
      return toast.error("Buổi tập đã kết thúc, không thể tạo mã QR!");
    }
    setQrRehearsal(item);
    setShowQRModal(true);
    setQrToken("");
    setQrImageError(false);
    fetchQRToken(item._id);
  };

  // Auto refresh token every 60s without flashing spinner
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (showQRModal && qrRehearsal) {
      interval = setInterval(() => {
        fetchQRToken(qrRehearsal._id, true);
      }, 60000);
    }
    return () => clearInterval(interval);
  }, [showQRModal, qrRehearsal]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newForm.date || !newForm.time || !newForm.location) {
      return toast.error("Vui lòng nhập ngày, giờ và địa điểm phòng tập!");
    }
    try {
      await api.post("/rehearsals", newForm);
      toast.success("Đã lên lịch tập ráp mới thành công!");
      setShowCreateModal(false);
      setNewForm({ date: "", time: "", location: "", content: "" });
      await fetchRehearsals();
    } catch {
      toast.error("Lỗi tạo lịch tập");
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm("Bạn có chắc chắn muốn xóa lịch tập này?")) return;
    try {
      await api.delete(`/rehearsals/${id}`);
      toast.success("Đã xóa buổi tập");
      await fetchRehearsals();
    } catch {
      toast.error("Lỗi xóa buổi tập");
    }
  };

  const toggleExpand = (item: RehearsalItem) => {
    if (expandedId === item._id) {
      setExpandedId(null);
    } else {
      setExpandedId(item._id);
      setEditingAttendance(JSON.parse(JSON.stringify(item.attendance || [])));
    }
  };

  const changeStatus = (memberId: string, newStatus: AttendanceStatus) => {
    setEditingAttendance(prev => prev.map(m => {
      if (m.user?._id === memberId || m._id === memberId) {
        const fine = calculateFine(newStatus);
        return { ...m, status: newStatus, fine };
      }
      return m;
    }));
  };

  const handleSaveAttendance = async (rehearsalId: string) => {
    const item = rehearsals.find(r => r._id === rehearsalId);
    if (item && (item.isPast || isRehearsalPastClient(item.date, item.time))) {
      return toast.error("Buổi tập đã kết thúc, không thể chỉnh sửa sổ điểm danh!");
    }

    setSavingAttendance(true);
    try {
      const payload = {
        attendance: editingAttendance.map(m => ({
          user: m.user?._id || m.user,
          status: m.status,
          fine: m.fine
        }))
      };
      await api.put(`/rehearsals/${rehearsalId}/attendance`, payload);
      toast.success("Đã lưu bảng điểm danh thành công!");
      await fetchRehearsals();
      setExpandedId(null);
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      toast.error(axiosErr.response?.data?.message || "Lỗi lưu điểm danh");
    } finally {
      setSavingAttendance(false);
    }
  };

  const handleRsvp = async (rehearsalId: string, status: "going" | "busy" | "none", noteText?: string) => {
    const item = rehearsals.find(r => r._id === rehearsalId);
    if (item && (item.isPast || isRehearsalPastClient(item.date, item.time))) {
      return toast.error("Buổi tập đã kết thúc, không thể thay đổi phản hồi!");
    }

    setSubmittingRsvpId(rehearsalId);
    try {
      const payload: { status: string; note?: string } = { status };
      if (noteText !== undefined) {
        payload.note = noteText;
      }
      await api.post(`/rehearsals/${rehearsalId}/rsvp`, payload);
      toast.success(
        status === "going"
          ? "Đã xác nhận tham gia!"
          : status === "busy"
          ? "Đã lưu phản hồi bận!"
          : "Đã hủy phản hồi tham gia!"
      );
      if (showRsvpModal) setShowRsvpModal(false);
      setRsvpBusyNote("");
      await fetchRehearsals();
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { message?: string } } };
      toast.error(axiosErr.response?.data?.message || "Lỗi cập nhật phản hồi tham gia");
    } finally {
      setSubmittingRsvpId(null);
    }
  };

  const copyToClipboard = async (text: string, type: "token" | "link") => {
    const ok = await copyTextToClipboard(text);
    if (!ok) {
      toast.error("Không thể sao chép tự động trên trình duyệt này!");
      return;
    }
    if (type === "token") {
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
      toast.success("Đã sao chép token điểm danh!");
    } else {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
      toast.success("Đã sao chép link điểm danh gửi Zalo nhóm!");
    }
  };

  const getCheckInUrl = () => {
    if (typeof window === "undefined" || !qrRehearsal || !qrToken) return "";
    return `${window.location.origin}/checkin/${qrRehearsal._id}?t=${qrToken}`;
  };

  // Sắp xếp Lịch tập ráp (Mặc định: Mới nhất đến cũ nhất)
  const sortedRehearsals = [...rehearsals]
    .filter(r => 
      (r.content || "").toLowerCase().includes(searchTerm.toLowerCase()) ||
      (r.location || "").toLowerCase().includes(searchTerm.toLowerCase())
    )
    .sort((a, b) => {
      const dateA = new Date(a.date).getTime() || 0;
      const dateB = new Date(b.date).getTime() || 0;
      return sortOrder === "newest" ? dateB - dateA : dateA - dateB;
    });

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-6 space-y-6 w-full max-w-full overflow-x-hidden">
      
      {/* Header Banner */}
      <div className="ui-card p-5 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <span className="px-2.5 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200 text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#F27024]" />
              <span>LỊCH TRÌNH TẬP LUYỆN FPTU</span>
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
              Quản Lý Lịch Tập Ráp FPTU
            </h1>
          </div>
          <p className="text-xs sm:text-sm font-medium text-slate-600 mt-1">
            Lên lịch tập, xác nhận quân số (RSVP), QR điểm danh và sổ chuyên cần.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <Link
            href="/checkin"
            className="ui-button-secondary text-xs uppercase tracking-wider flex-1 sm:flex-initial justify-center flex items-center gap-2 py-2.5 px-4"
          >
            <Camera className="w-4 h-4 text-[#F27024]" />
            <span>Quét QR Điểm Danh</span>
          </Link>

          {isAdmin && (
            <button
              onClick={() => setShowCreateModal(true)}
              className="ui-button-primary text-xs uppercase tracking-wider flex-1 sm:flex-initial justify-center flex items-center gap-2 py-2.5 px-4 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Lên Lịch Tập Mới</span>
            </button>
          )}
        </div>
      </div>

      {/* Toolbar: Tìm kiếm & Sắp xếp Lịch Trình */}
      <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3">
        <div className="relative flex-1 min-w-0">
          <div className="absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
            <Search size={16} />
          </div>
          <input
            type="text"
            placeholder="Tìm theo nội dung bài tập, địa điểm..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 rounded-2xl border border-slate-200 bg-white shadow-sm focus:ring-2 ring-[#F27024] font-medium outline-none text-slate-800 transition text-xs sm:text-sm"
          />
        </div>

        {/* Nút Sắp xếp Lịch trình */}
        <div className="relative flex items-center shrink-0">
          <div className="flex items-center gap-1.5 px-3.5 py-2.5 bg-white border border-slate-200 rounded-2xl shadow-sm text-xs font-bold text-slate-700 w-full sm:w-auto justify-between sm:justify-start">
            <div className="flex items-center gap-1.5">
              <ArrowUpDown size={15} className="text-[#F27024] shrink-0" />
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Sắp xếp:</span>
            </div>
            <div className="relative flex items-center">
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as "newest" | "oldest")}
                className="bg-transparent outline-none cursor-pointer font-bold text-slate-800 text-xs pr-5 appearance-none"
                title="Sắp xếp danh sách lịch tập"
              >
                <option value="newest">Mới nhất trước (Mặc định)</option>
                <option value="oldest">Cũ nhất trước</option>
              </select>
              <ChevronDown size={13} className="text-slate-400 pointer-events-none absolute right-0" />
            </div>
          </div>
        </div>
      </div>

      {/* Main List */}
      {loading ? (
        <div className="text-center py-24">
          <Loader className="w-8 h-8 text-indigo-600 animate-spin mx-auto mb-3" />
          <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">Đang nạp lịch tập...</p>
        </div>
      ) : sortedRehearsals.length === 0 ? (
        <div className="ui-card p-12 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center mx-auto">
            <Music size={28} />
          </div>
          <h3 className="font-bold text-base text-slate-800">Không tìm thấy lịch tập ráp nào</h3>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            Hãy thử tìm bằng từ khóa khác hoặc bấm &quot;Lên Lịch Tập Mới&quot; để thiết lập buổi tập mới.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {sortedRehearsals.map((item) => {
            const isExpanded = expandedId === item._id;
            const isPast = Boolean(item.isPast || isRehearsalPastClient(item.date, item.time));
            const presentCount = (item.attendance || []).filter(a => a.status === "present").length;
            const lateCount = (item.attendance || []).filter(a => a.status === "late").length;
            const totalFines = (item.attendance || []).reduce((acc, curr) => acc + (curr.fine || 0), 0);

            // RSVP stats
            const goingCount = (item.responses || []).filter(r => r.status === "going").length;
            const busyCount = (item.responses || []).filter(r => r.status === "busy").length;

            // Current member's RSVP
            const myResponse = (item.responses || []).find(r => {
              const uid = typeof r.user === "object" ? r.user?._id : r.user;
              return uid?.toString() === user?._id?.toString();
            });

            return (
              <div key={item._id} className="ui-card overflow-hidden transition-all border border-slate-200">
                <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  
                  {/* Left: Session Info */}
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                      {/* Past Lock Badge (R4) */}
                      {isPast ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-xs font-extrabold uppercase tracking-wider flex items-center gap-1 shadow-xs">
                          <Lock className="w-3 h-3 text-slate-500" />
                          <span>Đã kết thúc</span>
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 text-xs font-extrabold uppercase tracking-wider flex items-center gap-1 shadow-xs">
                          <Clock className="w-3 h-3 text-indigo-600" />
                          <span>Sắp diễn ra</span>
                        </span>
                      )}

                      <span className="px-3 py-1 rounded-lg bg-indigo-50 text-indigo-700 font-extrabold text-xs border border-indigo-200 flex items-center gap-1.5">
                        <Calendar className="w-3.5 h-3.5 text-indigo-600" />
                        {new Date(item.date).toLocaleDateString("vi-VN", { weekday: "short", day: "2-digit", month: "2-digit", year: "numeric" })}
                      </span>
                      <span className="px-3 py-1 rounded-lg bg-slate-100 text-slate-700 font-extrabold text-xs flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-slate-500" />
                        {item.time}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                        <MapPin className="w-3.5 h-3.5 text-rose-500" />
                        {item.location}
                      </span>
                    </div>

                    {item.content && (
                      <p className="text-xs text-slate-600 font-medium bg-slate-50 p-2.5 rounded-lg border border-slate-100 max-w-2xl">
                        <strong>Nội dung ráp:</strong> {item.content}
                      </p>
                    )}

                    {/* RSVP Preview Counts */}
                    <div className="flex items-center gap-2 text-xs font-bold pt-1">
                      <span className="text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 rounded-md flex items-center gap-1">
                        <UserCheck className="w-3.5 h-3.5 text-emerald-600" />
                        <span>{goingCount} đi</span>
                      </span>
                      {busyCount > 0 && (
                        <span className="text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-0.5 rounded-md flex items-center gap-1">
                          <UserX className="w-3.5 h-3.5 text-rose-600" />
                          <span>{busyCount} bận</span>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Right: Attendance Stats & Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2.5">
                    
                    {/* Attendance Pill */}
                    <div className="text-right pr-2 hidden sm:block">
                      <div className="text-xs font-bold text-slate-900">
                        <span className="text-emerald-600">{presentCount} có mặt</span> · <span className="text-amber-600">{lateCount} trễ</span>
                      </div>
                      {totalFines > 0 && (
                        <span className="text-[10px] font-bold text-rose-600 block">
                          Phạt: {new Intl.NumberFormat("vi-VN").format(totalFines)}đ
                        </span>
                      )}
                    </div>

                    {/* Dedicated Detail / Admin Page Navigation Button (F8 / R3) */}
                    <Link
                      href={`/rehearsals/${item._id}`}
                      className="px-3 py-2 rounded-xl bg-orange-50 hover:bg-orange-100 text-[#F27024] font-bold text-xs flex items-center gap-1.5 transition-colors border border-orange-200 shadow-xs"
                      title="Xem chi tiết & Quản lý buổi tập"
                    >
                      <Layers className="w-4 h-4" />
                      <span>{isAdmin ? "Quản lý & Điểm danh" : canGenerateQR ? "Quản lý & QR" : "Chi tiết"}</span>
                    </Link>

                    {/* QR Code Action for Admin & Manager */}
                    {canGenerateQR && (
                      <button
                        onClick={() => handleOpenQRModal(item)}
                        disabled={isPast}
                        className={`px-3 py-2 rounded-xl bg-indigo-50 text-indigo-700 hover:bg-indigo-100 border border-indigo-200 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer ${
                          isPast ? "opacity-50 pointer-events-none cursor-not-allowed" : ""
                        }`}
                        title={isPast ? "Buổi tập đã kết thúc - Mã QR đã khóa" : "Tạo mã QR & Token điểm danh"}
                      >
                        <QrCode className="w-4 h-4" />
                        <span>Mã QR</span>
                      </button>
                    )}

                    {/* Check In Button for Members */}
                    <Link
                      href={`/checkin?rehearsalId=${item._id}`}
                      aria-disabled={isPast}
                      tabIndex={isPast ? -1 : undefined}
                      onClick={(e) => {
                        if (isPast) e.preventDefault();
                      }}
                      className={`px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs flex items-center gap-1.5 transition-colors ${
                        isPast ? "opacity-50 pointer-events-none cursor-not-allowed" : ""
                      }`}
                    >
                      <Camera className="w-4 h-4 text-indigo-600" />
                      <span>Điểm danh</span>
                    </Link>

                    {/* Toggle Attendance Details (Admin only) */}
                    {isAdmin && (
                      <button
                        onClick={() => toggleExpand(item)}
                        className={`px-3 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border ${
                          isExpanded 
                            ? "bg-slate-900 text-white border-slate-900" 
                            : "bg-white hover:bg-slate-50 text-slate-700 border-slate-200"
                        }`}
                      >
                        <Users className="w-4 h-4" />
                        <span>Sổ điểm danh</span>
                        {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                    )}

                    {/* Delete Rehearsal (Admin only) */}
                    {isAdmin && (
                      <button
                        onClick={() => handleDelete(item._id)}
                        className="p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors cursor-pointer"
                        title="Xóa lịch tập"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}

                  </div>
                </div>

                {/* Member RSVP Status & Action Bar (F10 / R2) */}
                <div className="px-5 sm:px-6 py-3 bg-slate-50/70 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-600">RSVP của bạn:</span>
                    {myResponse?.status === "going" ? (
                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-extrabold flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Tham gia được</span>
                      </span>
                    ) : myResponse?.status === "busy" ? (
                      <span
                        className="px-2.5 py-0.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-extrabold flex items-center gap-1"
                        title={myResponse.note || "Báo bận"}
                      >
                        <XCircle className="w-3.5 h-3.5 text-rose-600" />
                        <span>Báo bận{myResponse.note ? `: "${myResponse.note}"` : ""}</span>
                      </span>
                    ) : (
                      <span className="px-2.5 py-0.5 rounded-lg bg-slate-200/80 text-slate-600 border border-slate-300 text-xs font-bold flex items-center gap-1">
                        <HelpCircle className="w-3.5 h-3.5 text-slate-400" />
                        <span>Chưa phản hồi</span>
                      </span>
                    )}
                  </div>

                  {/* Member RSVP Buttons */}
                  <div
                    className={`flex items-center gap-1.5 ${
                      isPast ? "opacity-50 pointer-events-none" : ""
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isPast || submittingRsvpId === item._id}
                      onClick={() => handleRsvp(item._id, "going")}
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1 transition cursor-pointer ${
                        myResponse?.status === "going"
                          ? "bg-emerald-600 text-white shadow-xs"
                          : "bg-emerald-50 text-emerald-700 hover:bg-emerald-100 border border-emerald-200"
                      }`}
                    >
                      <CheckCircle2 size={13} />
                      <span>Đi được</span>
                    </button>

                    <button
                      type="button"
                      disabled={isPast || submittingRsvpId === item._id}
                      onClick={() => {
                        setRsvpModalRehearsal(item);
                        setRsvpBusyNote(myResponse?.status === "busy" ? myResponse.note || "" : "");
                        setShowRsvpModal(true);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1 transition cursor-pointer ${
                        myResponse?.status === "busy"
                          ? "bg-rose-600 text-white shadow-xs"
                          : "bg-rose-50 text-rose-700 hover:bg-rose-100 border border-rose-200"
                      }`}
                    >
                      <XCircle size={13} />
                      <span>Bận</span>
                    </button>

                    {myResponse && myResponse.status !== "none" && (
                      <button
                        type="button"
                        disabled={isPast || submittingRsvpId === item._id}
                        onClick={() => handleRsvp(item._id, "none")}
                        className="px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-500 hover:text-slate-800 bg-slate-200/60 hover:bg-slate-200 transition cursor-pointer"
                      >
                        Hủy
                      </button>
                    )}

                    {submittingRsvpId === item._id && (
                      <Loader className="w-3.5 h-3.5 animate-spin text-slate-500 ml-1" />
                    )}
                  </div>
                </div>

                {/* Expanded Attendance Matrix (Admin only) */}
                {isExpanded && isAdmin && (
                  <div className="border-t border-slate-200 bg-slate-50/60 p-5 sm:p-6 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Users className="w-4 h-4 text-indigo-600" />
                        <h4 className="font-extrabold text-xs uppercase tracking-wider text-slate-900">
                          Bảng Điểm Danh Buổi Tập
                        </h4>
                        {isPast && (
                          <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                            Đã khóa (buổi tập đã kết thúc)
                          </span>
                        )}
                      </div>
                      
                      <button
                        onClick={() => handleSaveAttendance(item._id)}
                        disabled={savingAttendance || isPast}
                        className={`ui-button-primary text-xs py-2 px-3.5 flex items-center gap-1.5 ${
                          isPast ? "opacity-50 pointer-events-none cursor-not-allowed" : ""
                        }`}
                      >
                        {savingAttendance ? <Loader className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        <span>Lưu Điểm Danh</span>
                      </button>
                    </div>

                    <div className={`grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 ${isPast ? "opacity-60 pointer-events-none" : ""}`}>
                      {editingAttendance.map((m) => {
                        const memberId = m.user?._id || m._id;
                        const fullName = m.user?.fullName || "Thành viên";
                        const instrument = m.user?.instrument || "";

                        return (
                          <div key={memberId} className="bg-white p-3.5 rounded-xl border border-slate-200 space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-xs text-slate-900 truncate">{fullName}</span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                {m.status === "pending" && (
                                  <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                    Chưa điểm danh
                                  </span>
                                )}
                                {instrument && (
                                  <span className="text-[10px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                    {instrument}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="ios-segmented-container p-0.5 grid grid-cols-4 gap-0.5 text-[11px] font-bold">
                              <button
                                type="button"
                                disabled={isPast}
                                onClick={() => changeStatus(memberId, "present")}
                                className={`ios-segmented-item py-1 text-center font-bold cursor-pointer transition-all ${
                                  m.status === "present"
                                    ? "bg-emerald-600 text-white shadow-xs font-black"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                Có mặt
                              </button>
                              <button
                                type="button"
                                disabled={isPast}
                                onClick={() => changeStatus(memberId, "late")}
                                className={`ios-segmented-item py-1 text-center font-bold cursor-pointer transition-all ${
                                  m.status === "late"
                                    ? "bg-amber-500 text-white shadow-xs font-black"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                Đi trễ
                              </button>
                              <button
                                type="button"
                                disabled={isPast}
                                onClick={() => changeStatus(memberId, "absent")}
                                className={`ios-segmented-item py-1 text-center font-bold cursor-pointer transition-all ${
                                  m.status === "absent"
                                    ? "bg-rose-600 text-white shadow-xs font-black"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                Vắng
                              </button>
                              <button
                                type="button"
                                disabled={isPast}
                                onClick={() => changeStatus(memberId, "excused")}
                                className={`ios-segmented-item py-1 text-center font-bold cursor-pointer transition-all ${
                                  m.status === "excused"
                                    ? "bg-sky-600 text-white shadow-xs font-black"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                Phép
                              </button>
                            </div>

                            {m.fine > 0 && (
                              <div className="flex justify-between items-center text-[10px] text-rose-600 font-bold pt-1 border-t border-slate-100">
                                <span>Tiền phạt:</span>
                                <span>{new Intl.NumberFormat("vi-VN").format(m.fine)}đ</span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* CREATE REHEARSAL MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
          <div className="ui-card w-full max-w-[calc(100vw-1.5rem)] sm:max-w-md p-5 sm:p-7 space-y-5 rounded-[2rem] shadow-[0_25px_60px_-15px_rgba(0,0,0,0.3)] animate-scale-in">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Calendar className="w-5 h-5 text-indigo-600" />
                <h3 className="font-extrabold text-base text-slate-900">Lên Lịch Tập Mới</h3>
              </div>
              <button 
                onClick={() => setShowCreateModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreate} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Ngày tập *</label>
                  <input
                    type="date"
                    required
                    value={newForm.date}
                    onChange={(e) => setNewForm({ ...newForm, date: e.target.value })}
                    className="ui-input w-full text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-bold text-slate-700">Giờ tập *</label>
                  <input
                    type="time"
                    required
                    value={newForm.time}
                    onChange={(e) => setNewForm({ ...newForm, time: e.target.value })}
                    className="ui-input w-full text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Địa điểm / Phòng tập *</label>
                <input
                  type="text"
                  required
                  placeholder="Ví dụ: Phòng tập FPTU - Tòa Alpha, ĐH FPT..."
                  value={newForm.location}
                  onChange={(e) => setNewForm({ ...newForm, location: e.target.value })}
                  className="ui-input w-full text-xs"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-700">Nội dung / Bài tập ráp</label>
                <textarea
                  rows={3}
                  placeholder="Danh sách bài cần ráp, chia tone, bài hát mới..."
                  value={newForm.content}
                  onChange={(e) => setNewForm({ ...newForm, content: e.target.value })}
                  className="ui-input w-full text-xs resize-none"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="ui-button-secondary flex-1 text-xs cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="ui-button-primary flex-1 text-xs cursor-pointer"
                >
                  Tạo Lịch Tập
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QR MODAL FOR ADMIN */}
      {showQRModal && qrRehearsal && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
          <div className="ui-card w-full max-w-[calc(100vw-1.5rem)] sm:max-w-sm p-5 sm:p-6 text-center space-y-4 rounded-[2rem] shadow-[0_25px_60px_-15px_rgba(0,0,0,0.3)] animate-scale-in">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-1.5">
                <QrCode className="w-5 h-5 text-indigo-600" />
                <h3 className="font-extrabold text-sm text-slate-900">Mã QR Điểm Danh Live</h3>
              </div>
              <button 
                onClick={() => setShowQRModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-slate-500 font-medium">
              Buổi tập ngày {new Date(qrRehearsal.date).toLocaleDateString("vi-VN")} lúc {qrRehearsal.time}
            </p>

            {/* QR Box with Dynamic SVG Placeholder / Canvas */}
            <div className="relative mx-auto w-52 h-52 bg-slate-900 rounded-2xl flex flex-col items-center justify-center p-4 text-white shadow-inner">
              {qrLoading ? (
                <Loader className="w-8 h-8 text-indigo-400 animate-spin" />
              ) : (
                <div className="space-y-2 text-center">
                  <div className="w-36 h-36 mx-auto bg-white p-2 rounded-xl flex items-center justify-center overflow-hidden">
                    {!qrImageError && getCheckInUrl() ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`https://api.qrserver.com/v1/create-qr-code/?size=180x180&data=${encodeURIComponent(getCheckInUrl())}`}
                        alt="QR Code"
                        onError={() => setQrImageError(true)}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <div className="text-[11px] text-slate-600 font-bold text-center px-2">
                        Không tải được ảnh QR. Dùng mã token bên dưới để điểm danh.
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono block">
                    Mã làm mới mỗi 60s
                  </span>
                </div>
              )}
            </div>

            {/* Token String Display & Copy */}
            <div className="bg-slate-50 p-3 rounded-2xl border border-slate-200/80 flex items-center justify-between shadow-xs">
              <div className="flex flex-col text-left">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Mã điểm danh (8 ký tự)
                </span>
                <span className="text-lg font-mono font-black text-slate-900 tracking-wider">
                  {qrToken || "ĐANG TẠO..."}
                </span>
              </div>
              <button
                onClick={() => copyToClipboard(qrToken, "token")}
                className="px-3 py-2 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl text-slate-700 font-semibold text-xs flex items-center gap-1.5 transition-all shadow-xs cursor-pointer active:scale-95"
                title="Sao chép Mã Token"
              >
                {copiedToken ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-600 font-bold">Đã chép</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Sao chép mã</span>
                  </>
                )}
              </button>
            </div>

            {/* Send Link Button */}
            <button
              onClick={() => copyToClipboard(getCheckInUrl(), "link")}
              className="w-full ui-button-primary text-xs py-2.5 flex items-center justify-center gap-2 cursor-pointer"
            >
              {copiedLink ? <Check size={14} /> : <ExternalLink size={14} />}
              <span>{copiedLink ? "Đã sao chép link!" : "Sao Chép Link Gửi Zalo"}</span>
            </button>
          </div>
        </div>
      )}

      {/* MEMBER RSVP BUSY REASON MODAL */}
      {showRsvpModal && rsvpModalRehearsal && (
        <div className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
          <div className="ui-card w-full max-w-[calc(100vw-1.5rem)] sm:max-w-md p-5 sm:p-6 space-y-4 rounded-3xl shadow-2xl animate-scale-in">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <XCircle className="w-5 h-5 text-rose-600" />
                <h3 className="font-extrabold text-sm sm:text-base text-slate-900">
                  Báo Bận / Vắng Mặt
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowRsvpModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <p className="text-xs text-slate-500 font-medium">
              Buổi tập ngày {new Date(rsvpModalRehearsal.date).toLocaleDateString("vi-VN")} lúc {rsvpModalRehearsal.time} tại {rsvpModalRehearsal.location}.
            </p>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-700">Lý do báo vắng (tùy chọn):</label>
              <textarea
                rows={3}
                placeholder="Ví dụ: Kẹt lịch học quân sự, trùng show diễn, việc gia đình..."
                value={rsvpBusyNote}
                onChange={(e) => setRsvpBusyNote(e.target.value)}
                className="ui-input w-full text-xs sm:text-sm resize-none"
              />
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRsvpModal(false)}
                className="ui-button-secondary flex-1 text-xs py-2.5 cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={submittingRsvpId === rsvpModalRehearsal._id}
                onClick={() => handleRsvp(rsvpModalRehearsal._id, "busy", rsvpBusyNote)}
                className="ui-button-primary flex-1 text-xs py-2.5 bg-rose-600 hover:bg-rose-700 border-rose-600 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {submittingRsvpId === rsvpModalRehearsal._id ? <Loader className="w-3.5 h-3.5 animate-spin" /> : null}
                <span>Xác Nhận Báo Bận</span>
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
