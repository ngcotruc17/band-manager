"use client";
 
import React, { useState, useEffect, useContext } from "react";
import api from '../../services/api'; 
import { AuthContext } from "../../context/AuthContext";
import { calculateFine, AttendanceStatus } from "../../utils/fine";
import { copyTextToClipboard } from "../../utils/clipboard";
import { isRehearsalPastClient } from "../../utils/rehearsalTime";
import Link from "next/link";
import toast from "react-hot-toast";
import { 
  Calendar, MapPin, User, Phone, DollarSign, Plus, Search, 
  CheckCircle, XCircle, Clock, Music, FileText, Loader, Lock, Unlock, PlayCircle, Check, Edit, Trash2,
  Users, ChevronDown, ChevronUp, Save, Camera, X, RefreshCw, Layers, ArrowUpDown
} from "lucide-react";
import BookingModal from "../../components/BookingModal"; 

interface ShowItem {
  _id: string;
  title: string;
  customerName: string;
  phone?: string;
  date: string;
  time: string;
  location: string;
  price: number;
  deposit: number;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  notes?: string;
  isRegistrationClosed: boolean;
  // Trường mới
  eventType?: string;
  memberCount?: number;
  dresscode?: string;
  extraFee?: number;
}

interface AttendanceItem {
  _id: string;
  user: {
    _id: string;
    fullName: string;
    email?: string;
  };
  status: AttendanceStatus;
  fine: number;
}

interface RehearsalItem {
  _id: string;
  date: string;
  time: string;
  location: string;
  content?: string;
  attendance: AttendanceItem[];
  isPast?: boolean;
}

export default function BookingAndRehearsalManager() {
  const { user } = useContext(AuthContext);
  const canManageShows = user?.role === 'admin' || user?.role === 'manager' || user?.role === 'staff';
  const isAdmin = user?.role === 'admin';
  
  // Tab điều khiển chính: "shows" (Lịch diễn) | "rehearsals" (Lịch tập ráp)
  const [subTab, setSubTab] = useState<"shows" | "rehearsals">("shows");

  // ==========================================
  // STATES & FUNCTIONS CHO LỊCH BIỂU DIỄN (SHOWS)
  // ==========================================
  const [bookings, setBookings] = useState<ShowItem[]>([]);
  const [loadingBookings, setLoadingBookings] = useState(true);
  const [showBookingModal, setShowBookingModal] = useState(false);
  const [bookingSearchTerm, setBookingSearchTerm] = useState("");
  const [editingBookingId, setEditingBookingId] = useState<string | null>(null);
  const [bookingActiveTab, setBookingActiveTab] = useState("all");
  type BookingSortOption = "newest" | "oldest" | "price-desc" | "price-asc";
  const [bookingSort, setBookingSort] = useState<BookingSortOption>("newest");
  const [rehearsalSort, setRehearsalSort] = useState<"newest" | "oldest">("newest");
  const [isSavingBooking, setIsSavingBooking] = useState(false);

  const initialBookingForm = {
    title: "", customerName: "", phone: "", date: "", time: "", location: "",
    price: "", deposit: "", notes: "",
    eventType: "", memberCount: "", dresscode: "", extraFee: ""
  };
  const [bookingFormData, setBookingFormData] = useState(initialBookingForm);

  const fetchBookings = async () => {
    try {
      const res = await api.get('/shows'); 
      setBookings(res.data || []);
    } catch {
      toast.error("Lỗi tải danh sách show");
    } finally {
      setLoadingBookings(false);
    }
  };

  const handleBookingChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setBookingFormData({ ...bookingFormData, [e.target.name]: e.target.value });
  };

  const handleBookingEditClick = (e: React.MouseEvent, item: ShowItem) => {
    e.preventDefault(); 
    e.stopPropagation();
    const formattedDate = item.date ? new Date(item.date).toISOString().split('T')[0] : "";
    setEditingBookingId(item._id);
    setBookingFormData({
      title: item.title || "",
      customerName: item.customerName || "",
      phone: item.phone || "",
      date: formattedDate,
      time: item.time || "",
      location: item.location || "",
      price: String(item.price || 0),
      deposit: String(item.deposit || 0),
      notes: item.notes || "",
      eventType: item.eventType || "",
      memberCount: String(item.memberCount || ""),
      dresscode: item.dresscode || "",
      extraFee: String(item.extraFee || "")
    });
    setShowBookingModal(true);
  };

  const handleBookingCreateClick = () => {
    setEditingBookingId(null);
    setBookingFormData(initialBookingForm); 
    setShowBookingModal(true);
  };

  const handleBookingSave = async () => {
    if (isSavingBooking) return;
    if (
      !bookingFormData.title?.trim() ||
      !bookingFormData.customerName?.trim() ||
      !bookingFormData.date ||
      !bookingFormData.time?.trim() ||
      !bookingFormData.location?.trim() ||
      bookingFormData.price === undefined ||
      bookingFormData.price === ''
    ) {
      toast.error("Vui lòng nhập các thông tin bắt buộc!");
      return;
    }
    
    setIsSavingBooking(true);
    try {
      const sanitizedPayload = {
        ...bookingFormData,
        price: Number(bookingFormData.price) || 0,
        deposit: bookingFormData.deposit === "" ? 0 : Number(bookingFormData.deposit) || 0,
        extraFee: bookingFormData.extraFee === "" ? 0 : Number(bookingFormData.extraFee) || 0,
        memberCount: bookingFormData.memberCount === "" ? undefined : Number(bookingFormData.memberCount)
      };
      if (editingBookingId) {
        await api.put(`/shows/${editingBookingId}`, sanitizedPayload);
        toast.success("Đã cập nhật thông tin show!");
      } else {
        await api.post('/shows', sanitizedPayload);
        toast.success("Đã tạo lịch diễn mới thành công!");
      }
      setShowBookingModal(false);
      setBookingFormData(initialBookingForm);
      setEditingBookingId(null);
      fetchBookings();
    } catch (err: unknown) {
      const errorObj = err as { response?: { data?: { message?: string } } };
      toast.error(errorObj.response?.data?.message || "Lỗi thao tác");
    } finally {
      setIsSavingBooking(false);
    }
  };

  const handleBookingDelete = async (e: React.MouseEvent, id: string) => {
    e.preventDefault(); 
    e.stopPropagation();
    if (!window.confirm("Bạn chắc chắn muốn xóa show này?")) return;
    try { 
      await api.delete(`/shows/${id}`); 
      toast.success("Đã xóa"); 
      fetchBookings(); 
    } catch { 
      toast.error("Lỗi xóa"); 
    }
  };

  const updateBookingStatus = async (e: React.MouseEvent, id: string, status: string) => {
    e.preventDefault(); 
    e.stopPropagation();
    try { 
      await api.put(`/shows/${id}/status`, { status }); 
      toast.success("Đã cập nhật trạng thái!"); 
      fetchBookings(); 
    } catch { 
      toast.error("Lỗi cập nhật"); 
    }
  };

  const toggleBookingLock = async (e: React.MouseEvent, id: string) => {
    e.preventDefault(); 
    e.stopPropagation();
    try { 
      await api.put(`/shows/${id}/toggle-registration`); 
      toast.success("Đã thay đổi trạng thái đăng ký"); 
      fetchBookings(); 
    } catch { 
      toast.error("Lỗi thao tác"); 
    }
  };

  // ==========================================
  // STATES & FUNCTIONS CHO LỊCH TẬP RÁP (REHEARSALS)
  // ==========================================
  const [rehearsals, setRehearsals] = useState<RehearsalItem[]>([]);
  const [loadingRehearsals, setLoadingRehearsals] = useState(true);
  const [showRehearsalModal, setShowRehearsalModal] = useState(false);
  const [rehearsalForm, setRehearsalForm] = useState({ date: "", time: "", location: "", content: "" });
  const [expandedRehearsalId, setExpandedRehearsalId] = useState<string | null>(null);
  const [editingAttendance, setEditingAttendance] = useState<AttendanceItem[]>([]);

  const [showQRModal, setShowQRModal] = useState(false);
  const [qrRehearsal, setQrRehearsal] = useState<RehearsalItem | null>(null);
  const [qrToken, setQrToken] = useState("");
  const [qrLoading, setQrLoading] = useState(false);

  const fetchRehearsals = async () => {
    try {
      const res = await api.get("/rehearsals");
      setRehearsals(res.data || []);
    } catch { 
      toast.error("Lỗi tải lịch tập"); 
    } finally { 
      setLoadingRehearsals(false); 
    }
  };

  const handleRehearsalCreate = async () => {
    if (!rehearsalForm.date || !rehearsalForm.time || !rehearsalForm.location) return toast.error("Vui lòng nhập đủ thông tin");
    try {
      await api.post("/rehearsals", rehearsalForm);
      toast.success("Đã lên lịch tập mới thành công!");
      setShowRehearsalModal(false);
      setRehearsalForm({ date: "", time: "", location: "", content: "" });
      fetchRehearsals();
    } catch { 
      toast.error("Lỗi tạo lịch"); 
    }
  };

  const handleRehearsalDelete = async (id: string) => {
    if (!window.confirm("Xóa lịch tập này?")) return;
    try {
      await api.delete(`/rehearsals/${id}`);
      toast.success("Đã xóa");
      fetchRehearsals();
    } catch { 
      toast.error("Lỗi xóa"); 
    }
  };

  const toggleRehearsalExpand = (item: RehearsalItem) => {
    if (expandedRehearsalId === item._id) {
      setExpandedRehearsalId(null);
    } else {
      setExpandedRehearsalId(item._id);
      setEditingAttendance(JSON.parse(JSON.stringify(item.attendance || [])));
    }
  };

  const changeAttendanceStatus = (memberId: string, newStatus: AttendanceStatus) => {
    setEditingAttendance(prev => prev.map(m => {
      const mUserId = m.user?._id || m.user;
      if (mUserId === memberId || m._id === memberId) {
        const fine = calculateFine(newStatus);
        return { ...m, status: newStatus, fine };
      }
      return m;
    }));
  };

  const saveRehearsalAttendance = async (rehearsalId: string) => {
    const target = rehearsals.find(r => r._id === rehearsalId);
    if (target && (target.isPast || isRehearsalPastClient(target.date, target.time))) {
      return toast.error("Buổi tập đã kết thúc, không thể chỉnh sửa sổ điểm danh!");
    }
    try {
      const payload = {
        attendance: editingAttendance.map(m => ({
          user: m.user?._id || m.user,
          status: m.status,
          fine: m.fine
        }))
      };
      await api.put(`/rehearsals/${rehearsalId}/attendance`, payload);
      toast.success("Đã cập nhật điểm danh!");
      await fetchRehearsals();
      setExpandedRehearsalId(null);
    } catch { 
      toast.error("Lỗi lưu điểm danh"); 
    }
  };

  const fetchQRToken = async (rehearsalId: string, silent = false) => {
    if (!silent) setQrLoading(true);
    try {
      const res = await api.get(`/rehearsals/${rehearsalId}/qr-token`);
      setQrToken(res.data.token);
    } catch {
      if (!silent) toast.error("Không thể tạo mã QR điểm danh");
    } finally {
      if (!silent) setQrLoading(false);
    }
  };

  const handleShowRehearsalQR = (item: RehearsalItem) => {
    const isPast = Boolean(item.isPast || isRehearsalPastClient(item.date, item.time));
    if (isPast) {
      return toast.error("Buổi tập đã kết thúc, không thể tạo mã QR!");
    }
    setQrRehearsal(item);
    setShowQRModal(true);
    setQrToken("");
    fetchQRToken(item._id);
  };

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (showQRModal && qrRehearsal) {
      interval = setInterval(() => {
        fetchQRToken(qrRehearsal._id, true);
      }, 60000);
    }
    return () => clearInterval(interval);
  }, [showQRModal, qrRehearsal]);

  // Nạp dữ liệu ban đầu
  useEffect(() => {
    let isCancelled = false;
    const initData = async () => {
      await Promise.resolve();
      if (isCancelled) return;
      fetchBookings();
      fetchRehearsals();
    };
    initData();
    return () => {
      isCancelled = true;
    };
  }, []);

  // Tính toán số liệu Shows
  const currentMonth = new Date().getMonth();
  const showsThisMonth = bookings.filter(b => b.date && new Date(b.date).getMonth() === currentMonth).length;
  const totalBookingRevenue = bookings.reduce((sum, b) => sum + (Number(b.price) || 0), 0);
  const pendingBookingRevenue = bookings.reduce((sum, b) => sum + ((Number(b.price) || 0) - (Number(b.deposit) || 0)), 0);

  const filteredBookings = bookings.filter(b => {
    const matchSearch = b.title.toLowerCase().includes(bookingSearchTerm.toLowerCase()) ||
                        (b.customerName || "").toLowerCase().includes(bookingSearchTerm.toLowerCase()) ||
                        (b.location || "").toLowerCase().includes(bookingSearchTerm.toLowerCase());
    const matchTab = bookingActiveTab === "all" || b.status === bookingActiveTab;
    return matchSearch && matchTab;
  });

  // Sắp xếp Lịch diễn (Mặc định: Mới nhất đến cũ nhất)
  const sortedBookings = [...filteredBookings].sort((a, b) => {
    const dateA = new Date(a.date).getTime() || 0;
    const dateB = new Date(b.date).getTime() || 0;
    if (bookingSort === "newest") return dateB - dateA;
    if (bookingSort === "oldest") return dateA - dateB;
    if (bookingSort === "price-desc") return (b.price || 0) - (a.price || 0);
    if (bookingSort === "price-asc") return (a.price || 0) - (b.price || 0);
    return dateB - dateA;
  });

  // Sắp xếp Lịch tập ráp (Mặc định: Mới nhất đến cũ nhất)
  const sortedRehearsals = [...rehearsals].sort((a, b) => {
    const dateA = new Date(a.date).getTime() || 0;
    const dateB = new Date(b.date).getTime() || 0;
    return rehearsalSort === "newest" ? dateB - dateA : dateA - dateB;
  });

  // Tính toán số liệu Rehearsals
  const totalRehearsalFines = rehearsals.reduce((acc, curr) => {
    const list = curr.attendance || []; 
    return acc + list.reduce((sum, m) => sum + (m.fine || 0), 0);
  }, 0);

  const getQRLinkOrigin = () => {
    if (typeof window !== 'undefined') {
      return window.location.origin;
    }
    return 'http://localhost:3000';
  };

  return (
    <div className="max-w-7xl mx-auto px-3.5 sm:px-8 py-4 sm:py-6 space-y-6 w-full max-w-full overflow-x-hidden">
      
      {/* HEADER HỆ THỐNG */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 pb-4 border-b border-slate-200/80">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-3 tracking-tight">
            <span className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-[#F27024] to-[#EA580C] text-white flex items-center justify-center shadow-md shadow-orange-500/25 border border-white/20">
              <Calendar size={20} />
            </span>
            QUẢN LÝ LỊCH TRÌNH FPTU BAND
          </h1>
          <p className="text-xs text-slate-500 font-medium mt-1">
            Quản lý lịch diễn, tập ráp và chuyên cần FPTU Band.
          </p>
        </div>

        {/* 🍏 iOS Segmented Control Chọn Phân Hệ */}
        <div className="ios-segmented-container w-full md:w-auto self-stretch md:self-auto max-w-full no-scrollbar">
          <button
            onClick={() => setSubTab("shows")}
            className={`ios-segmented-item flex-1 md:flex-none justify-center text-xs truncate min-w-0 ${
              subTab === "shows" ? "active" : ""
            }`}
          >
            <Calendar className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Lịch Biểu Diễn ({bookings.length})</span>
          </button>
          <button
            onClick={() => setSubTab("rehearsals")}
            className={`ios-segmented-item flex-1 md:flex-none justify-center text-xs truncate min-w-0 ${
              subTab === "rehearsals" ? "active" : ""
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Lịch Tập Ráp ({rehearsals.length})</span>
          </button>
        </div>
      </div>

      {subTab === "shows" && (
        <div className="space-y-6">
          {/* Thống kê Show */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="ui-card p-5 flex items-center justify-between">
              <div>
                <p className="text-indigo-600 text-xs font-bold uppercase tracking-wider">Show tháng này</p>
                <h3 className="text-2xl font-black text-slate-900 mt-1">{showsThisMonth}</h3>
              </div>
              <div className="w-10 h-10 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center border border-indigo-100"><Calendar size={20}/></div>
            </div>

            <div className="ui-card p-5 flex items-center justify-between">
              <div>
                <p className="text-emerald-600 text-xs font-bold uppercase tracking-wider">Tổng Doanh thu</p>
                <h3 className="text-2xl font-black text-slate-900 mt-1">{(totalBookingRevenue/1000000).toFixed(1)}M</h3>
              </div>
              <div className="w-10 h-10 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center border border-emerald-100"><DollarSign size={20}/></div>
            </div>
            
            <div className="ui-card p-5 flex items-center justify-between">
              <div>
                <p className="text-amber-600 text-xs font-bold uppercase tracking-wider">Chờ thanh toán</p>
                <h3 className="text-2xl font-black text-amber-600 mt-1">{(pendingBookingRevenue/1000000).toFixed(1)}M</h3>
              </div>
              <div className="w-10 h-10 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center border border-amber-100"><Clock size={20}/></div>
            </div>
          </div>

          {/* Bộ lọc và Tìm kiếm */}
          <div className="flex flex-col lg:flex-row justify-between gap-3 items-stretch w-full min-w-0">
            <div className="relative flex-1 flex items-center min-w-0">
              <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400">
                <Search size={18}/>
              </div>
              <input 
                type="text" placeholder="Tìm tên show, khách hàng, địa điểm..." 
                className="ui-input w-full pl-11 min-w-0 text-xs sm:text-sm"
                value={bookingSearchTerm} onChange={(e) => setBookingSearchTerm(e.target.value)}
              />
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 w-full lg:w-auto min-w-0">
              <div className="ios-segmented-container overflow-x-auto max-w-full no-scrollbar pb-0.5 flex-1 sm:flex-initial">
                {[
                  { id: "all", name: "Tất cả" },
                  { id: "pending", name: "Chờ duyệt" },
                  { id: "confirmed", name: "Sắp diễn" },
                  { id: "completed", name: "Đã diễn" }
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setBookingActiveTab(tab.id)}
                    className={`ios-segmented-item whitespace-nowrap text-xs ${
                      bookingActiveTab === tab.id ? "active" : ""
                    }`}
                  >
                    {tab.name}
                  </button>
                ))}
              </div>

              {/* Nút Sắp xếp Lịch diễn */}
              <div className="relative flex items-center shrink-0">
                <div className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-xl shadow-2xs text-xs font-bold text-slate-700">
                  <ArrowUpDown size={14} className="text-[#F27024] shrink-0" />
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider hidden sm:inline">Sắp xếp:</span>
                  <select
                    value={bookingSort}
                    onChange={(e) => setBookingSort(e.target.value as BookingSortOption)}
                    className="bg-transparent outline-none cursor-pointer font-bold text-slate-800 text-xs pr-4 appearance-none"
                    title="Sắp xếp danh sách lịch diễn"
                  >
                    <option value="newest">Mới nhất trước (Mặc định)</option>
                    <option value="oldest">Cũ nhất trước</option>
                    <option value="price-desc">Thù lao cao nhất</option>
                    <option value="price-asc">Thù lao thấp nhất</option>
                  </select>
                  <ChevronDown size={12} className="text-slate-400 pointer-events-none absolute right-2.5" />
                </div>
              </div>

              {user && (
                <button onClick={handleBookingCreateClick} className="ui-button-primary flex items-center justify-center gap-2 text-xs uppercase tracking-wider whitespace-nowrap py-2.5 px-4 rounded-xl shrink-0">
                  <Plus size={16}/> {canManageShows ? "Lên Lịch / Xếp Show" : "Đặt Show (Book Band)"}
                </button>
              )}
            </div>
          </div>

          {/* Danh sách Bookings */}
          <div className="grid grid-cols-1 gap-5 w-full min-w-0">
            {loadingBookings ? (
              <div className="text-center py-20"><Loader className="animate-spin mx-auto text-indigo-500" size={32}/></div>
            ) : sortedBookings.length === 0 ? (
               <div className="text-center py-16 ui-card border-dashed">
                  <Music size={36} className="mx-auto text-slate-400 mb-3"/>
                  <p className="text-slate-500 text-xs font-semibold">Không tìm thấy show diễn nào.</p>
               </div>
            ) : (
              sortedBookings.map((item) => (
                <div key={item._id} className="ui-card ui-card-hover group overflow-hidden w-full min-w-0">
                  <Link href={`/bookings/${item._id}`} className="p-4 sm:p-6 flex flex-col md:flex-row gap-4 sm:gap-6 items-stretch md:items-start cursor-pointer w-full min-w-0">
                    
                    {/* Calendar Date Card */}
                    <div className="flex-shrink-0 w-full md:w-24 h-14 md:h-24 bg-gradient-to-br from-slate-900 to-indigo-950 rounded-2xl border border-slate-800 flex flex-row md:flex-col items-center justify-between md:justify-center px-4 md:p-3 text-center shadow-sm">
                      <span className="text-indigo-300 font-extrabold uppercase text-[10px] tracking-wider mb-0 md:mb-0.5">Tháng {new Date(item.date).getMonth() + 1}</span>
                      <span className="text-xl md:text-3xl font-black text-white leading-none">{new Date(item.date).getDate()}</span>
                      <span className="text-slate-400 text-[10px] font-bold md:mt-1">{new Date(item.date).getFullYear()}</span>
                    </div>

                    {/* Show Details */}
                    <div className="flex-1 w-full min-w-0 space-y-3 sm:space-y-4">
                      <div className="flex flex-col sm:flex-row justify-between items-start gap-2 sm:gap-3">
                        <div className="min-w-0 flex-1">
                          <h3 className="text-base sm:text-lg font-black text-slate-900 group-hover:text-indigo-600 transition-colors break-words">{item.title}</h3>
                          <div className="flex flex-wrap items-center gap-2 sm:gap-3 text-xs font-semibold text-slate-500 mt-1">
                            <span className="flex items-center gap-1 truncate"><User size={14} className="text-indigo-500 shrink-0"/> {item.customerName}</span>
                            <span className="hidden sm:block text-slate-300">•</span>
                            <span className="flex items-center gap-1"><Phone size={14} className="text-emerald-600 shrink-0"/> {item.phone || "---"}</span>
                          </div>
                        </div>
                        <div className="shrink-0 self-start">
                          {item.status === 'completed' && <span className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200 shadow-sm"><CheckCircle size={14}/> Đã diễn</span>}
                          {item.status === 'pending' && <span className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 text-xs font-bold border border-amber-200 shadow-sm animate-pulse"><Clock size={14}/> Chờ duyệt</span>}
                          {item.status === 'confirmed' && (
                            item.isRegistrationClosed 
                              ? <span className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 text-xs font-bold border border-rose-200 shadow-sm"><Lock size={14}/> Đã chốt ĐK</span>
                              : <span className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-bold border border-indigo-200 shadow-sm"><CheckCircle size={14}/> Đang nhận ĐK</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2 text-xs">
                        <div className="flex items-center gap-1.5 bg-slate-100 px-2.5 sm:px-3 py-1.5 rounded-lg text-slate-700 font-bold shrink-0"><Clock size={14} className="text-amber-500"/> {item.time}</div>
                        <div className="flex items-center gap-1.5 bg-slate-100 px-2.5 sm:px-3 py-1.5 rounded-lg text-slate-700 font-bold max-w-full sm:max-w-[200px] truncate"><MapPin size={14} className="text-indigo-500 shrink-0"/> {item.location}</div>
                        {item.eventType && <div className="flex items-center gap-1.5 bg-indigo-50 text-indigo-700 px-2.5 sm:px-3 py-1.5 rounded-lg font-bold border border-indigo-200 shrink-0">{item.eventType}</div>}
                        {item.memberCount && <div className="flex items-center gap-1.5 bg-slate-100 px-2.5 sm:px-3 py-1.5 rounded-lg text-slate-700 font-bold shrink-0"><Users size={14} className="text-purple-600"/> {item.memberCount} người</div>}
                        {item.notes && <div className="flex items-center gap-1.5 bg-amber-50 text-amber-800 px-2.5 sm:px-3 py-1.5 rounded-lg font-medium italic border border-amber-200 max-w-full sm:max-w-[220px] truncate"><FileText size={14}/> {item.notes}</div>}
                      </div>
                    </div>

                    {/* Financial Overview */}
                    <div className="flex-shrink-0 w-full md:w-44 bg-slate-50 rounded-2xl p-3.5 sm:p-4 border border-slate-200 flex flex-col justify-center">
                       <div className="text-left md:text-right mb-2">
                          <p className="text-[9px] text-slate-500 font-bold uppercase tracking-wider">Cát-xê / người</p>
                          <p className="text-lg md:text-xl font-black text-emerald-600 mt-0.5">{(item.price || 0).toLocaleString()}đ</p>
                       </div>
                       <div className="flex justify-between text-[11px] font-bold border-t border-slate-200 pt-2 mt-1">
                          <span className="text-slate-500">Cọc: {(item.deposit || 0).toLocaleString()}</span>
                          <span className={(item.price - item.deposit) > 0 ? "text-rose-600" : "text-emerald-600"}>
                            {(item.price - item.deposit) > 0 ? `Bù: ${(item.price - item.deposit).toLocaleString()}` : "Đã đủ"}
                          </span>
                       </div>
                    </div>
                  </Link>
                  
                  {/* TOOLBAR ADMIN & CÁN BỘ PHÒNG BAN */}
                  {canManageShows && (
                    <div className="bg-slate-50/90 border-t border-slate-200 p-3 flex flex-wrap justify-end gap-2 items-center px-4 sm:px-6 w-full min-w-0">
                       <button onClick={(e) => handleBookingEditClick(e, item)} className="text-xs font-bold text-slate-700 bg-white border border-slate-300 px-3 py-1.5 rounded-xl hover:bg-slate-100 shadow-sm flex items-center gap-1.5 transition">
                          <Edit size={13}/> Sửa
                       </button>
                       <button onClick={(e) => handleBookingDelete(e, item._id)} className="text-xs font-bold text-rose-600 bg-white border border-rose-200 px-3 py-1.5 rounded-xl hover:bg-rose-50 shadow-sm flex items-center gap-1.5 transition">
                          <Trash2 size={13}/> Xóa
                       </button>

                       {item.status === 'pending' && (
                            <button onClick={(e) => updateBookingStatus(e, item._id, 'confirmed')} className="text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-3.5 py-1.5 rounded-xl shadow-sm flex items-center gap-1.5 transition">
                               <PlayCircle size={13}/> Duyệt & Mở Nhận ĐK
                            </button>
                       )}

                       {item.status === 'confirmed' && (
                         <>
                            <button onClick={(e) => toggleBookingLock(e, item._id)} className={`text-xs font-bold px-3.5 py-1.5 rounded-xl shadow-sm flex items-center gap-1.5 text-white transition ${item.isRegistrationClosed ? 'bg-amber-500 hover:bg-amber-600' : 'bg-rose-500 hover:bg-rose-600'}`}>
                               {item.isRegistrationClosed ? <><Unlock size={13}/> Mở đăng ký</> : <><Lock size={13}/> Chốt sổ đăng ký</>}
                            </button>
                            <button onClick={(e) => updateBookingStatus(e, item._id, 'completed')} className="text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 px-3.5 py-1.5 rounded-xl shadow-sm flex items-center gap-1.5 transition">
                              <Check size={13}/> Hoàn thành
                            </button>
                         </>
                       )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

        {subTab === "rehearsals" && (
          <div className="space-y-8 animate-fade-in">
            {/* Thống kê Lịch tập */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="ui-card p-6 flex items-center justify-between">
                <div>
                  <p className="text-indigo-600 text-xs font-bold uppercase tracking-wider">Số buổi tập ráp band</p>
                  <h3 className="text-3xl font-black text-slate-900 mt-1">{rehearsals.length}</h3>
                </div>
                <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-2xl flex items-center justify-center shadow-sm border border-indigo-100"><Music size={24}/></div>
              </div>
              
              <div className="ui-card p-6 flex items-center justify-between">
                <div>
                  <p className="text-rose-600 text-xs font-bold uppercase tracking-wider">Quỹ phạt chờ thu</p>
                  <h3 className="text-3xl font-black text-rose-600 mt-1">{totalRehearsalFines.toLocaleString()}đ</h3>
                </div>
                <div className="w-12 h-12 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center shadow-sm border border-rose-100"><DollarSign size={24}/></div>
              </div>
            </div>

            {/* Thanh bar công cụ */}
            <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3">
              <span className="text-xs text-slate-500 font-bold uppercase tracking-wider">Nhật ký tập ráp định kỳ</span>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                {/* Nút Sắp xếp Lịch tập ráp */}
                <div className="relative flex items-center shrink-0">
                  <div className="flex items-center gap-1.5 px-3 py-2 bg-white border border-slate-200 rounded-xl shadow-2xs text-xs font-bold text-slate-700">
                    <ArrowUpDown size={14} className="text-[#F27024] shrink-0" />
                    <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider hidden sm:inline">Sắp xếp:</span>
                    <select
                      value={rehearsalSort}
                      onChange={(e) => setRehearsalSort(e.target.value as "newest" | "oldest")}
                      className="bg-transparent outline-none cursor-pointer font-bold text-slate-800 text-xs pr-4 appearance-none"
                      title="Sắp xếp danh sách lịch tập"
                    >
                      <option value="newest">Mới nhất trước (Mặc định)</option>
                      <option value="oldest">Cũ nhất trước</option>
                    </select>
                    <ChevronDown size={12} className="text-slate-400 pointer-events-none absolute right-2.5" />
                  </div>
                </div>

                <Link href="/checkin" className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-slate-900 hover:bg-black text-white px-4 py-2.5 rounded-xl font-bold shadow-md transition transform active:scale-[0.98] text-xs uppercase tracking-wider">
                  <Camera size={16}/> Quét QR Điểm Danh
                </Link>
                {isAdmin && (
                  <button onClick={() => setShowRehearsalModal(true)} className="flex-1 sm:flex-initial flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 rounded-xl font-bold shadow-md shadow-indigo-500/10 transition transform active:scale-[0.98] text-xs uppercase tracking-wider">
                    <Plus size={16}/> Lên Lịch Tập
                  </button>
                )}
              </div>
            </div>

            {/* Danh sách Rehearsals */}
            <div className="space-y-5">
              {loadingRehearsals ? (
                <div className="text-center py-20"><Loader className="animate-spin mx-auto text-indigo-600" size={32}/></div>
              ) : sortedRehearsals.length === 0 ? (
                 <div className="text-center py-16 ui-card border-dashed">
                    <Music size={36} className="mx-auto text-slate-400 mb-3"/>
                    <p className="text-slate-500 text-xs font-semibold">Chưa có lịch tập nào được ghi nhận.</p>
                 </div>
              ) : (
                sortedRehearsals.map((item) => {
                  const isPast = Boolean(item.isPast || isRehearsalPastClient(item.date, item.time));
                  return (
                  <div key={item._id} className={`ui-card transition-all duration-300 overflow-hidden ${expandedRehearsalId === item._id ? 'ring-2 ring-indigo-500/30 shadow-md' : 'shadow-sm'}`}>
                    <div className="p-4 sm:p-6 flex flex-col md:flex-row gap-4 sm:gap-6">
                      
                      {/* Calendar Date Icon */}
                      <div className="flex-shrink-0 flex flex-row md:flex-col items-center justify-between md:justify-center w-full md:w-20 h-14 md:h-20 bg-slate-50 text-slate-800 rounded-2xl border border-slate-200 px-4 md:p-2 shadow-sm">
                        <span className="text-[10px] font-black uppercase text-indigo-600">{new Date(item.date).toLocaleString('vi', { month: 'short' })}</span>
                        <span className="text-xl md:text-3xl font-black leading-none">{new Date(item.date).getDate()}</span>
                      </div>

                      <div className="flex-1 min-w-0 space-y-2 sm:space-y-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base sm:text-lg font-black text-slate-900 leading-tight break-words">{item.content || "Buổi tập thường kỳ"}</h3>
                          {isPast && (
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-extrabold uppercase tracking-wider flex items-center gap-1">
                              <Lock size={10} /> Đã kết thúc
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-2 text-xs">
                          <div className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-lg text-slate-700 font-bold"><Clock size={14} className="text-orange-500"/> {item.time}</div>
                          <div className="flex items-center gap-1.5 bg-slate-100 px-3 py-1.5 rounded-lg text-slate-700 font-bold"><MapPin size={14} className="text-blue-500"/> {item.location}</div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 md:border-l md:pl-6 border-slate-200 justify-end md:justify-start">
                        {canManageShows && (
                          <button 
                            onClick={() => handleShowRehearsalQR(item)}
                            disabled={isPast}
                            className={`flex items-center gap-1 bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100 px-3 py-2 rounded-xl font-bold text-xs transition ${isPast ? 'opacity-50 pointer-events-none cursor-not-allowed' : ''}`}
                            title={isPast ? "Buổi tập đã kết thúc" : "Tạo mã QR điểm danh"}
                          >
                            <Camera size={14}/> Mã QR
                          </button>
                        )}
                        <button onClick={() => toggleRehearsalExpand(item)} className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-bold text-xs transition duration-150 ${expandedRehearsalId === item._id ? 'bg-indigo-600 text-white shadow-sm' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}>
                          <Users size={15}/> {isAdmin ? "Điểm danh" : "Thành viên"}
                          {expandedRehearsalId === item._id ? <ChevronUp size={15}/> : <ChevronDown size={15}/>}
                        </button>
                        {isAdmin && (
                          <button onClick={() => handleRehearsalDelete(item._id)} className="p-2 text-slate-400 hover:text-rose-500 hover:bg-rose-50 border border-transparent hover:border-rose-100 rounded-xl transition">
                            <Trash2 size={16}/>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Điểm danh mở rộng */}
                    {expandedRehearsalId === item._id && (
                      <div className="bg-slate-50/70 border-t border-slate-200 p-4 sm:p-6 md:p-7">
                        <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 ${isPast ? 'opacity-60 pointer-events-none' : ''}`}>
                          {(editingAttendance || []).map((m) => (
                            <div key={m.user?._id || m._id} className="flex items-center justify-between bg-white p-3.5 rounded-2xl border border-slate-200 shadow-sm hover:shadow-md transition min-w-0">
                              <div className="flex items-center gap-3 min-w-0 flex-1">
                                <div className="w-10 h-10 shrink-0 rounded-2xl bg-gradient-to-tr from-indigo-500/10 to-purple-500/10 text-indigo-700 flex items-center justify-center font-black text-sm border border-indigo-100">
                                  {m.user?.fullName?.charAt(0) || "?"}
                                </div>
                                <div className="min-w-0 flex-1">
                                  <p className="font-extrabold text-slate-900 text-xs md:text-sm leading-tight truncate">{m.user?.fullName || "Thành viên"}</p>
                                  <p className={`text-[10px] font-black uppercase mt-0.5 ${m.status === 'present' ? 'text-emerald-600' : m.status === 'late' ? 'text-amber-600' : m.status === 'absent' ? 'text-rose-600' : m.status === 'excused' ? 'text-sky-600' : 'text-slate-500'}`}>
                                     {m.status === 'pending' ? 'Chưa báo danh' : m.status === 'present' ? 'Có mặt' : m.status === 'late' ? 'Đi muộn' : m.status === 'excused' ? 'Có phép' : 'Vắng mặt'}
                                  </p>
                                </div>
                              </div>
                              
                              <div className="flex items-center gap-1 shrink-0 ml-2">
                                 {isAdmin ? (
                                   <>
                                     <button 
                                       disabled={isPast}
                                       onClick={() => changeAttendanceStatus(m.user?._id || m._id, 'present')} 
                                       title="Có mặt"
                                       className={`p-1.5 rounded-xl transition border ${m.status === 'present' ? 'bg-emerald-50 text-emerald-600 border-emerald-200 shadow-sm' : 'text-slate-400 hover:bg-slate-100 border-transparent'}`}
                                     >
                                       <CheckCircle size={15}/>
                                     </button>
                                     <button 
                                       disabled={isPast}
                                       onClick={() => changeAttendanceStatus(m.user?._id || m._id, 'late')} 
                                       title="Trễ (phạt 50k)"
                                       className={`p-1.5 rounded-xl transition border ${m.status === 'late' ? 'bg-amber-50 text-amber-600 border-amber-200 shadow-sm' : 'text-slate-400 hover:bg-slate-100 border-transparent'}`}
                                     >
                                       <Clock size={15}/>
                                     </button>
                                     <button 
                                       disabled={isPast}
                                       onClick={() => changeAttendanceStatus(m.user?._id || m._id, 'absent')} 
                                       title="Vắng (phạt 100k)"
                                       className={`p-1.5 rounded-xl transition border ${m.status === 'absent' ? 'bg-rose-50 text-rose-600 border-rose-200 shadow-sm' : 'text-slate-400 hover:bg-slate-100 border-transparent'}`}
                                     >
                                       <XCircle size={15}/>
                                     </button>
                                     <button 
                                       disabled={isPast}
                                       onClick={() => changeAttendanceStatus(m.user?._id || m._id, 'excused')} 
                                       title="Phép (0đ)"
                                       className={`px-2 py-1 rounded-xl text-[10px] font-black transition border ${m.status === 'excused' ? 'bg-sky-50 text-sky-600 border-sky-200 shadow-sm' : 'text-slate-400 hover:bg-slate-100 border-transparent'}`}
                                     >
                                       Phép
                                     </button>
                                   </>
                                 ) : m.fine > 0 && (
                                   <span className="px-2.5 py-1 bg-rose-50 text-rose-600 text-[10px] font-black rounded-xl border border-rose-200 shadow-sm">
                                     -{m.fine.toLocaleString()}đ
                                   </span>
                                 )}
                              </div>
                            </div>
                          ))}
                        </div>
                        {isAdmin && (
                          <div className="mt-5 flex justify-end">
                             <button
                               disabled={isPast}
                               onClick={() => saveRehearsalAttendance(item._id)}
                               className={`flex items-center gap-1.5 bg-slate-900 text-white px-5 py-2 rounded-xl font-black text-xs shadow-md hover:bg-black transition transform active:scale-95 tracking-wide ${isPast ? 'opacity-50 pointer-events-none cursor-not-allowed' : ''}`}
                             >
                               <Save size={14}/> LƯU BẢNG ĐIỂM DANH
                             </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  );
                })
              )}
            </div>
          </div>
        )}

      <BookingModal 
        isOpen={showBookingModal} 
        onClose={() => setShowBookingModal(false)} 
        onSave={handleBookingSave} 
        formData={bookingFormData} 
        handleChange={handleBookingChange} 
        editingId={editingBookingId} 
        isSaving={isSavingBooking}
      />

      {/* MODAL CREATE REHEARSAL */}
      {showRehearsalModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
           <div className="bg-white rounded-3xl w-full max-w-[calc(100vw-1.5rem)] sm:max-w-md shadow-2xl p-5 sm:p-8 border border-slate-200">
              <h3 className="text-xl font-black text-slate-900 mb-6 flex items-center gap-2.5">
                <span className="icon-chip icon-chip-indigo w-8 h-8"><Music size={16} /></span>
                <span>Lên Lịch Tập Mới</span>
              </h3>
              <div className="space-y-4 text-xs">
                 <div className="grid grid-cols-2 gap-4">
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Ngày tập</label>
                        <input type="date" className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 ring-indigo-500/20 outline-none font-bold text-slate-800" onChange={e => setRehearsalForm({...rehearsalForm, date: e.target.value})}/>
                    </div>
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Giờ tập</label>
                        <input type="time" className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 ring-indigo-500/20 outline-none font-bold text-slate-800" onChange={e => setRehearsalForm({...rehearsalForm, time: e.target.value})}/>
                    </div>
                 </div>
                 <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Địa điểm tập</label>
                    <input type="text" placeholder="Tên phòng tập (VD: Sonar Studio)..." className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 ring-indigo-500/20 outline-none font-medium text-slate-900" onChange={e => setRehearsalForm({...rehearsalForm, location: e.target.value})}/>
                 </div>
                 <div>
                    <label className="block text-[10px] font-bold text-slate-500 uppercase tracking-widest mb-1.5">Nội dung tập ráp (Tùy chọn)</label>
                    <textarea rows={3} placeholder="Ghi chú setlist bài ráp hôm nay..." className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 ring-indigo-500/20 outline-none font-medium text-slate-900" onChange={e => setRehearsalForm({...rehearsalForm, content: e.target.value})}></textarea>
                 </div>
              </div>
              <div className="mt-8 flex gap-2.5 justify-end text-xs font-bold">
                 <button onClick={() => setShowRehearsalModal(false)} className="px-4 py-2 text-slate-500 hover:bg-slate-100 rounded-xl transition">Hủy</button>
                 <button onClick={handleRehearsalCreate} className="px-5 py-2.5 bg-slate-900 text-white rounded-xl hover:bg-black transition shadow-md">TẠO LỊCH TẬP</button>
              </div>
           </div>
        </div>
      )}

      {/* Modal QR Điểm Danh (Admin) */}
      {showQRModal && qrRehearsal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-sm animate-fade-in">
           <div className="bg-white rounded-3xl w-full max-w-[calc(100vw-1.5rem)] sm:max-w-sm shadow-2xl p-5 sm:p-6 text-center border border-slate-200 animate-slide-up">
              <div className="flex justify-between items-center mb-4 pb-2 border-b border-slate-200">
                <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider">Mã QR Điểm Danh Buổi Tập</h3>
                <button onClick={() => setShowQRModal(false)} className="text-slate-400 hover:bg-slate-100 hover:text-slate-800 p-1.5 rounded-full transition"><X size={16}/></button>
              </div>

              <div className="bg-slate-50 p-6 rounded-2xl mb-4 border border-slate-200 flex flex-col items-center justify-center min-h-[260px]">
                {qrLoading && !qrToken ? (
                  <Loader className="animate-spin text-indigo-600" size={32}/>
                ) : qrToken ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img 
                      src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(`${getQRLinkOrigin()}/checkin/${qrRehearsal._id}?t=${qrToken}`)}`}
                      alt="Checkin QR"
                      className="w-48 h-48 object-contain rounded-xl shadow-md border border-white bg-white p-2"
                    />
                    <div className="mt-3 flex items-center gap-1.5 text-[10px] text-amber-600 font-extrabold bg-amber-50 px-2.5 py-1 rounded-md">
                      <RefreshCw size={10} className="animate-spin"/> Mã QR tự động làm mới sau 60s
                    </div>
                  </>
                ) : (
                  <p className="text-xs font-bold text-rose-500">Lỗi tạo mã QR. Vui lòng thử lại.</p>
                )}
              </div>

              <div className="text-xs text-left bg-slate-50 p-4 rounded-xl border border-slate-200 mb-6 space-y-1">
                <p className="font-extrabold text-slate-700">Thông tin buổi tập:</p>
                <p className="text-[11px] text-slate-600 font-semibold">• Ngày: {new Date(qrRehearsal.date).toLocaleDateString('vi-VN')}</p>
                <p className="text-[11px] text-slate-600 font-semibold">• Giờ tập: {qrRehearsal.time}</p>
                <p className="text-[11px] text-slate-600 font-semibold">• Địa điểm: {qrRehearsal.location}</p>
              </div>

              <div className="flex flex-col gap-2">
                {/* Hiển thị token thô để admin sao chép gửi cho thành viên */}
                {qrToken && (
                  <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5">
                    <p className="text-[9px] font-black text-slate-400 uppercase tracking-widest">Mã Token (gửi cho thành viên nếu không quét được)</p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 text-[10px] font-mono font-bold text-indigo-600 bg-indigo-50 px-2 py-1.5 rounded-lg border border-indigo-100 truncate select-all">
                        {qrToken}
                      </code>
                      <button
                        onClick={async () => {
                          const ok = await copyTextToClipboard(qrToken);
                          if (ok) toast.success("Đã sao chép mã token!");
                          else toast.error("Không thể sao chép tự động!");
                        }}
                        className="shrink-0 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg text-[10px] uppercase tracking-wide transition shadow-sm"
                      >
                        Sao chép
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex gap-2">
                  <button 
                    onClick={async () => {
                      const checkinUrl = `${getQRLinkOrigin()}/checkin/${qrRehearsal._id}?t=${qrToken}`;
                      const ok = await copyTextToClipboard(checkinUrl);
                      if (ok) toast.success("Đã sao chép link check-in!");
                      else toast.error("Không thể sao chép tự động!");
                    }}
                    className="flex-1 py-2.5 bg-slate-100 border border-slate-300 text-slate-700 font-bold rounded-lg text-xs hover:bg-slate-200 transition"
                  >
                    Sao chép Link
                  </button>
                  <button 
                    onClick={() => fetchQRToken(qrRehearsal._id)}
                    className="px-4 py-2.5 bg-indigo-50 border border-indigo-200 text-indigo-600 font-bold rounded-lg text-xs hover:bg-indigo-100 transition"
                  >
                    <RefreshCw size={14}/>
                  </button>
                </div>
              </div>
           </div>
        </div>
      )}
    </div>
  );
}
