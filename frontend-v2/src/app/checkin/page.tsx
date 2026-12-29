"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useParams, useSearchParams, useRouter } from "next/navigation";
import api from "../../services/api";
import {
  Camera, CheckCircle, XCircle, Loader, RefreshCw,
  QrCode, Music, KeyRound, Clock, ChevronDown, MapPin
} from "lucide-react";
import toast from "react-hot-toast";
import jsQR from "jsqr";
import { isRehearsalPastClient } from "../../utils/rehearsalTime";

const getCurrentCoords = (): Promise<{ latitude: number; longitude: number } | null> => {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude
        });
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 4000, maximumAge: 30000 }
    );
  });
};

interface RehearsalItem {
  _id: string;
  date: string;
  time: string;
  location: string;
  content?: string;
}

type Mode = "camera" | "manual";

function CheckInContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();

  const urlRehearsalId = (params?.rehearsalId as string) || searchParams?.get("rehearsalId") || searchParams?.get("r") || undefined;
  const tokenFromUrl = searchParams?.get("token") || searchParams?.get("t") || "";

  // Nếu URL đã có token sẵn (từ QR link), auto-submit luôn
  const [autoSubmitting, setAutoSubmitting] = useState(!!tokenFromUrl);
  const [mode, setMode] = useState<Mode>(tokenFromUrl ? "manual" : "camera");

  const [loading, setLoading] = useState<boolean>(false);
  const [availableRehearsals, setAvailableRehearsals] = useState<RehearsalItem[]>([]);
  const [selectedRehearsal, setSelectedRehearsal] = useState<string>(urlRehearsalId || "");
  const [prevUrlId, setPrevUrlId] = useState(urlRehearsalId);
  if (urlRehearsalId !== prevUrlId) {
    setPrevUrlId(urlRehearsalId);
    if (urlRehearsalId) {
      setSelectedRehearsal(urlRehearsalId);
    }
  }
  const [manualToken, setManualToken] = useState<string>(tokenFromUrl);
  const [result, setResult] = useState<{
    success: boolean;
    message: string;
    status?: string;
    fine?: number;
    canRequestBypass?: boolean;
    rehearsalIdUsed?: string;
  } | null>(null);
  const [bypassSubmitting, setBypassSubmitting] = useState(false);
  const [bypassSent, setBypassSent] = useState(false);

  // Camera QR scanner refs
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanLoopRef = useRef<number | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState("");
  const [scanning, setScanning] = useState(false);

  // Nạp danh sách buổi tập
  useEffect(() => {
    if (urlRehearsalId) return;
    let isCancelled = false;
    const fetchRehearsals = async () => {
      await Promise.resolve();
      if (isCancelled) return;
      try {
        const res = await api.get("/rehearsals");
        if (!isCancelled) {
          setAvailableRehearsals(res.data || []);
          if (res.data?.length > 0) setSelectedRehearsal(res.data[0]._id);
        }
      } catch {
        console.error("Lỗi nạp danh sách tập");
      }
    };
    fetchRehearsals();
    return () => {
      isCancelled = true;
    };
  }, [urlRehearsalId]);

  // API điểm danh
  const handleCheckInWithToken = useCallback(async (token: string, rehearsalId?: string) => {
    await Promise.resolve();
    if (!token) { toast.error("Mã token không hợp lệ!"); return; }

    setLoading(true);
    setAutoSubmitting(false);
    setBypassSent(false);
    try {
      const coords = await getCurrentCoords();
      const endpoint = rehearsalId ? `/rehearsals/${rehearsalId}/checkin` : `/rehearsals/checkin`;
      const res = await api.post(endpoint, { 
        token: token.trim(),
        rehearsalId: rehearsalId || undefined,
        ...(coords ? { coords } : {})
      });
      setResult({
        success: true,
        message: res.data.message || "Điểm danh thành công!",
        status: res.data.status,
        fine: res.data.fine
      });
      toast.success("Điểm danh thành công!");
    } catch (err: unknown) {
      const axiosError = err as { response?: { data?: { message?: string } } };
      const errMsg = axiosError.response?.data?.message || "Mã QR/Token hết hạn hoặc không hợp lệ. Vui lòng thử lại!";
      const isPastError = errMsg.includes("đã kết thúc");
      const isGpsError = errMsg.includes("GPS") || errMsg.includes("Vị trí") || errMsg.includes("định vị");
      const targetId = rehearsalId || selectedRehearsal || urlRehearsalId;
      const selectedObj = availableRehearsals.find(r => r._id === targetId);
      const isSelectedPast = selectedObj ? isRehearsalPastClient(selectedObj.date, selectedObj.time) : false;

      setResult({
        success: false,
        message: errMsg,
        canRequestBypass: isGpsError && !isPastError && !isSelectedPast && Boolean(targetId),
        rehearsalIdUsed: targetId
      });
      toast.error("Điểm danh thất bại");
    } finally {
      setLoading(false);
    }
  }, [availableRehearsals, selectedRehearsal, urlRehearsalId]);

  const handleRequestGpsBypass = async () => {
    const targetId = result?.rehearsalIdUsed || selectedRehearsal || urlRehearsalId;
    if (!targetId) {
      toast.error("Vui lòng chọn buổi tập trước khi gửi yêu cầu GPS Bypass!");
      return;
    }
    setBypassSubmitting(true);
    try {
      const res = await api.post(`/rehearsals/${targetId}/gps-bypass`);
      setBypassSent(true);
      toast.success(res.data?.message || "Đã gửi yêu cầu duyệt GPS tới Ban quản trị!");
    } catch (err: unknown) {
      const axiosError = err as { response?: { data?: { message?: string } } };
      toast.error(axiosError.response?.data?.message || "Không thể gửi yêu cầu duyệt GPS");
    } finally {
      setBypassSubmitting(false);
    }
  };

  // Auto-submit nếu có token từ URL
  useEffect(() => {
    if (tokenFromUrl && (selectedRehearsal || urlRehearsalId)) {
      const timer = setTimeout(() => {
        handleCheckInWithToken(tokenFromUrl, selectedRehearsal || urlRehearsalId);
      }, 0);
      return () => clearTimeout(timer);
    } else if (tokenFromUrl && !selectedRehearsal) {
      const timer = setTimeout(() => {
        handleCheckInWithToken(tokenFromUrl);
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [tokenFromUrl, selectedRehearsal, urlRehearsalId, handleCheckInWithToken]);

  // Dừng camera
  const stopCamera = useCallback(() => {
    if (scanLoopRef.current) cancelAnimationFrame(scanLoopRef.current);
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    setCameraReady(false);
    setScanning(false);
  }, []);

  // Xử lý khi phát hiện QR
  const handleQRDetected = useCallback((data: string) => {
    setScanning(false);
    stopCamera();
    toast.success("Đã quét được mã QR!");

    // Trích xuất token và rehearsalId từ URL trong QR hoặc nhận diện token thô
    let token = data;
    let detectedRehearsalId: string | null = null;
    try {
      const url = new URL(data);
      const t = url.searchParams.get("token") || url.searchParams.get("t");
      const pathParts = url.pathname.split("/checkin/");
      const pathId = pathParts.length > 1 ? pathParts[1].split("/")[0] : null;
      const rId = url.searchParams.get("rehearsalId") || url.searchParams.get("r") || (pathId || null);
      if (t) token = t;
      if (rId) {
        detectedRehearsalId = rId;
        if (!selectedRehearsal) setSelectedRehearsal(rId);
      }
    } catch {
      // data là token thô (ví dụ: "8F3A29B1")
    }

    const rehearsalId = detectedRehearsalId || selectedRehearsal || urlRehearsalId || "";
    handleCheckInWithToken(token, rehearsalId || undefined);
  }, [selectedRehearsal, urlRehearsalId, handleCheckInWithToken, stopCamera]);

  // Khởi động camera
  const startCamera = useCallback(async () => {
    await Promise.resolve();
    setCameraError("");
    setCameraReady(false);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } }
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.onloadedmetadata = () => {
          videoRef.current?.play()?.catch(() => {});
          setCameraReady(true);
          setScanning(true);
        };
      }
    } catch (err: unknown) {
      const errObj = err as Error;
      setCameraError(
        errObj.name === "NotAllowedError"
          ? "Bạn chưa cấp quyền truy cập camera. Vui lòng cho phép quyền camera và thử lại."
          : "Không thể mở camera. Vui lòng kiểm tra thiết bị hoặc dùng tab Nhập Mã."
      );
    }
  }, []);

  // Vòng lặp scan QR từ frame camera
  useEffect(() => {
    if (!scanning || !cameraReady) return;

    const scan = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
        scanLoopRef.current = requestAnimationFrame(scan);
        return;
      }

      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imageData.data, imageData.width, imageData.height, {
        inversionAttempts: "dontInvert"
      });

      if (code?.data) {
        handleQRDetected(code.data);
        return; // Dừng scan sau khi phát hiện
      }

      scanLoopRef.current = requestAnimationFrame(scan);
    };

    scanLoopRef.current = requestAnimationFrame(scan);
    return () => { if (scanLoopRef.current) cancelAnimationFrame(scanLoopRef.current); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanning, cameraReady]);

  // Khởi động camera khi chuyển sang tab camera
  useEffect(() => {
    if (mode === "camera" && !result) {
      const timer = setTimeout(() => {
        startCamera();
      }, 0);
      return () => {
        clearTimeout(timer);
        stopCamera();
      };
    } else {
      const timer = setTimeout(() => {
        stopCamera();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [mode, result, startCamera, stopCamera]);

  // Submit từ form nhập tay
  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const rehearsalId = selectedRehearsal || urlRehearsalId || "";
    handleCheckInWithToken(manualToken, rehearsalId || undefined);
  };

  const resetAll = () => {
    setManualToken("");
    setResult(null);
    setMode("camera");
    if (urlRehearsalId) router.push("/checkin");
  };

  // ─── RENDER ────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-transparent flex items-center justify-center p-3.5 sm:p-4 relative overflow-hidden">
      {/* Background */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,#e2e8f0_1px,transparent_1px),linear-gradient(to_bottom,#e2e8f0_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_50%,#000_70%,transparent_100%)] opacity-50 pointer-events-none" />
      <div className="absolute top-0 right-0 -mt-20 -mr-20 w-96 h-96 bg-orange-200/30 rounded-full filter blur-[100px] pointer-events-none" />
      <div className="absolute bottom-0 left-0 -mb-20 -ml-20 w-80 h-80 bg-amber-200/20 rounded-full filter blur-[100px] pointer-events-none" />

      {/* 🍏 iOS / OneUI Fluid Frosted Glass Checkin Card */}
      <div className="w-full max-w-md ui-card rounded-[2.5rem] shadow-[0_25px_60px_-15px_rgba(242,112,36,0.18)] relative z-10 overflow-hidden">

        {/* Header */}
        <div className="px-7 pt-7 pb-5 text-center space-y-2 border-b border-slate-100">
          <div className="bg-gradient-to-tr from-[#F27024] to-[#EA580C] text-white w-14 h-14 rounded-2xl flex items-center justify-center mx-auto shadow-lg shadow-orange-500/20 mb-3 border border-white/30">
            <Camera size={26} />
          </div>
          <h2 className="text-xl font-black uppercase tracking-tight text-slate-800">Điểm Danh FPTU Band</h2>
          <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest">
            Quét mã QR hoặc nhập token từ Admin
          </p>
        </div>

        {/* Auto-submitting loader */}
        {autoSubmitting && (
          <div className="px-7 py-12 flex flex-col items-center gap-3">
            <Loader className="animate-spin text-indigo-600" size={32} />
            <p className="text-xs text-slate-500 font-bold uppercase tracking-wider">Đang xác thực điểm danh...</p>
          </div>
        )}

        {/* Loading */}
        {loading && !autoSubmitting && (
          <div className="px-7 py-12 flex flex-col items-center gap-3">
            <Loader className="animate-spin text-indigo-600" size={32} />
            <p className="text-xs text-slate-500 font-bold uppercase tracking-wider">Đang gửi điểm danh...</p>
          </div>
        )}

        {/* KẾT QUẢ */}
        {result && !loading && (
          <div className="px-7 py-8 space-y-5 text-center animate-fade-in">
            <div className={`w-20 h-20 rounded-full flex items-center justify-center mx-auto border-2 ${
              result.success
                ? "bg-emerald-50 text-emerald-600 border-emerald-200"
                : "bg-rose-50 text-rose-600 border-rose-200"
            }`}>
              {result.success ? <CheckCircle size={38} /> : <XCircle size={38} />}
            </div>
            <div>
              <h3 className={`font-black text-base mb-1 ${result.success ? "text-emerald-700" : "text-rose-600"}`}>
                {result.success ? "Điểm Danh Thành Công!" : "Điểm Danh Thất Bại"}
              </h3>
              <p className="text-xs text-slate-500 font-semibold leading-relaxed">{result.message}</p>
            </div>

            {result.success && result.status && (
              <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 text-left space-y-2.5 text-xs font-bold">
                <div className="flex justify-between items-center">
                  <span className="text-slate-400 uppercase text-[9px] tracking-wider">Trạng thái</span>
                  <span className={`uppercase font-black px-2.5 py-1 rounded-lg text-[10px] inline-flex items-center gap-1.5 ${
                    result.status === "present"
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-amber-50 text-amber-700 border border-amber-200"
                  }`}>
                    {result.status === "present" ? (
                      <><CheckCircle size={12} className="text-emerald-600"/> Đúng giờ</>
                    ) : (
                      <><Clock size={12} className="text-amber-600"/> Đi muộn</>
                    )}
                  </span>
                </div>
                <div className="flex justify-between items-center">
                  <span className="text-slate-400 uppercase text-[9px] tracking-wider">Phạt đi trễ</span>
                  <span className={result.fine ? "text-rose-600 font-black" : "text-emerald-600"}>
                    {result.fine ? `${result.fine.toLocaleString("vi-VN")}đ` : "Không có"}
                  </span>
                </div>
              </div>
            )}

            {!result.success && result.canRequestBypass && (
              <div className="bg-amber-50 p-4 rounded-2xl border border-amber-200 text-left space-y-3">
                <div className="flex items-start gap-2 text-xs text-amber-800 font-semibold">
                  <MapPin size={16} className="text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Gặp sự cố định vị GPS? Bạn có thể gửi yêu cầu duyệt có mặt thủ công tới Ban quản trị.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={bypassSubmitting || bypassSent}
                  onClick={handleRequestGpsBypass}
                  className="w-full py-2.5 bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-bold rounded-xl text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  {bypassSubmitting ? (
                    <Loader size={14} className="animate-spin" />
                  ) : (
                    <MapPin size={14} />
                  )}
                  <span>
                    {bypassSent
                      ? "Đã gửi yêu cầu duyệt GPS"
                      : bypassSubmitting
                      ? "Đang gửi yêu cầu..."
                      : "Yêu cầu duyệt thủ công (GPS Bypass)"}
                  </span>
                </button>
              </div>
            )}

            <button
              onClick={resetAll}
              className="w-full py-3.5 bg-slate-900 hover:bg-black text-white font-black rounded-2xl shadow-md transition active:scale-[0.98] flex items-center justify-center gap-2 text-xs uppercase tracking-wider"
            >
              <RefreshCw size={14} /> Điểm Danh Lại
            </button>
          </div>
        )}

        {/* FORM CHÍNH */}
        {!result && !loading && !autoSubmitting && (
          <div className="p-5 sm:p-7 space-y-5">

            {/* Chọn buổi tập */}
            {!urlRehearsalId && (
              <div className="space-y-1.5">
                <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                  Buổi Tập Ráp *
                </label>
                {availableRehearsals.length === 0 ? (
                  <div className="flex items-center gap-3 p-4 bg-slate-50 border border-slate-200 rounded-2xl text-slate-400">
                    <Music size={18} className="shrink-0" />
                    <span className="text-xs font-semibold italic">Chưa có lịch tập nào</span>
                  </div>
                ) : (
                  <div className="relative flex items-center">
                    <select
                      value={selectedRehearsal}
                      onChange={(e) => setSelectedRehearsal(e.target.value)}
                      className="w-full p-3 pr-10 border border-slate-200 bg-slate-50 focus:bg-white rounded-2xl outline-none font-bold text-slate-800 text-sm transition focus:ring-2 ring-indigo-500/25 appearance-none cursor-pointer"
                    >
                      {availableRehearsals.map((r) => (
                        <option key={r._id} value={r._id}>
                          {new Date(r.date).toLocaleDateString("vi-VN")} — {r.time} · {r.location}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className="text-slate-400 pointer-events-none absolute right-3.5" />
                  </div>
                )}
              </div>
            )}

            {/* 🍏 iOS Segmented Mode Tabs */}
            <div className="ios-segmented-container w-full">
              <button
                onClick={() => setMode("camera")}
                className={`ios-segmented-item flex-1 justify-center ${
                  mode === "camera" ? "active" : ""
                }`}
              >
                <Camera size={14} /> <span>Quét QR</span>
              </button>
              <button
                onClick={() => setMode("manual")}
                className={`ios-segmented-item flex-1 justify-center ${
                  mode === "manual" ? "active" : ""
                }`}
              >
                <KeyRound size={14} /> <span>Nhập Mã</span>
              </button>
            </div>

            {/* ── TAB CAMERA ── */}
            {mode === "camera" && (
              <div className="space-y-4">
                <div className="relative w-full aspect-square bg-slate-900 rounded-3xl overflow-hidden border-2 border-slate-800 shadow-inner">
                  {/* Video feed */}
                  <video
                    ref={videoRef}
                    className="w-full h-full object-cover"
                    playsInline
                    muted
                  />
                  {/* Hidden canvas for jsQR */}
                  <canvas ref={canvasRef} className="hidden" />

                  {/* Overlay scanner frame */}
                  {cameraReady && (
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      {/* Dimmed border */}
                      <div className="absolute inset-0 bg-black/30" />
                      {/* Scanner box */}
                      <div className="relative w-56 h-56 z-10">
                        {/* Corner marks */}
                        {[
                          "top-0 left-0 border-t-4 border-l-4 rounded-tl-xl",
                          "top-0 right-0 border-t-4 border-r-4 rounded-tr-xl",
                          "bottom-0 left-0 border-b-4 border-l-4 rounded-bl-xl",
                          "bottom-0 right-0 border-b-4 border-r-4 rounded-br-xl"
                        ].map((cls, i) => (
                          <div key={i} className={`absolute w-10 h-10 border-indigo-400 ${cls}`} />
                        ))}
                        {/* Scanning line */}
                        <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-transparent via-indigo-400 to-transparent animate-[moveDown_2s_linear_infinite]" />
                      </div>
                      <p className="absolute bottom-4 left-0 right-0 text-center text-[10px] font-black text-white/80 uppercase tracking-widest z-10">
                        Hướng camera vào mã QR
                      </p>
                    </div>
                  )}

                  {/* Camera loading */}
                  {!cameraReady && !cameraError && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900">
                      <Loader className="animate-spin text-indigo-400" size={28} />
                      <p className="text-xs text-slate-400 font-bold uppercase tracking-wider">Đang mở camera...</p>
                    </div>
                  )}

                  {/* Camera error */}
                  {cameraError && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-900 p-6 text-center">
                      <XCircle className="text-rose-500" size={32} />
                      <p className="text-xs text-slate-400 font-semibold leading-relaxed">{cameraError}</p>
                      <button
                        onClick={startCamera}
                        className="mt-2 px-4 py-2 bg-indigo-600 text-white rounded-xl font-bold text-xs transition hover:bg-indigo-700"
                      >
                        Thử lại
                      </button>
                    </div>
                  )}
                </div>

                <p className="text-center text-[10px] text-slate-400 font-medium">
                  Không quét được? Chuyển sang tab{" "}
                  <button onClick={() => setMode("manual")} className="text-indigo-600 font-black underline">
                    Nhập Mã
                  </button>{" "}
                  và dán token do Admin gửi.
                </p>
              </div>
            )}

            {/* ── TAB NHẬP MÃ ── */}
            {mode === "manual" && (
              <form onSubmit={handleManualSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                    Mã Token điểm danh *
                  </label>
                  <div className="relative flex items-center">
                    <div className="absolute left-4 flex items-center pointer-events-none text-slate-400">
                      <QrCode size={18} />
                    </div>
                    <input
                      type="text"
                      required
                      placeholder="Nhập mã điểm danh 8 ký tự (VD: 8F3A29B1)..."
                      className="w-full pl-12 pr-4 py-4 border border-slate-200 bg-slate-50 focus:bg-white rounded-2xl outline-none font-mono font-bold text-slate-800 text-sm tracking-wider uppercase transition focus:ring-2 ring-indigo-500/25 shadow-inner"
                      value={manualToken}
                      onChange={(e) => setManualToken(e.target.value.toUpperCase())}
                      autoComplete="off"
                    />
                  </div>
                  <p className="text-[10px] text-slate-400 font-medium pl-1">
                    Admin tạo mã từ: Lịch trình → Lịch Tập Ráp → nút <strong>Mã QR</strong> → <strong>Sao chép mã</strong>
                  </p>
                </div>

                <button
                  type="submit"
                  disabled={!manualToken.trim()}
                  className="w-full py-4 bg-gradient-to-r from-indigo-600 to-fuchsia-600 hover:from-indigo-700 hover:to-fuchsia-700 text-white font-black rounded-2xl shadow-lg shadow-indigo-600/15 transition active:scale-[0.98] flex items-center justify-center gap-2 text-sm uppercase tracking-wider disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <CheckCircle size={16} /> Xác Nhận Điểm Danh
                </button>
              </form>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="text-center text-[10px] text-slate-400 font-bold uppercase tracking-widest border-t border-slate-100 py-4">
          FPTU Band — Hệ thống điểm danh nội bộ
        </div>
      </div>

      {/* Scanning line animation */}
      <style>{`
        @keyframes moveDown {
          0% { top: 0; }
          100% { top: calc(100% - 2px); }
        }
      `}</style>
    </div>
  );
}

export default function CheckIn() {
  return (
    <React.Suspense
      fallback={
        <div className="w-full flex-1 flex items-center justify-center p-8">
          <Loader className="animate-spin text-[#F27024]" size={36} />
        </div>
      }
    >
      <CheckInContent />
    </React.Suspense>
  );
}
