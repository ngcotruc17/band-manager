"use client";

import React, { useState, useContext, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { AuthContext } from "../../context/AuthContext";
import { GoogleLogin } from "@react-oauth/google";
import { GOOGLE_CLIENT_ID } from "../../components/GoogleAuthWrapper";
import { Music, Lock, User, ArrowRight, Loader, Eye, EyeOff } from "lucide-react";
import toast from "react-hot-toast";

const getSafeRedirectPath = (rawRedirect: string | null): string => {
  if (!rawRedirect) return "/dashboard";
  if (rawRedirect.startsWith("/") && !rawRedirect.startsWith("//")) {
    return rawRedirect;
  }
  return "/dashboard";
};

function LoginContent() {
  const { login, loginWithGoogle, user, loading } = useContext(AuthContext);
  const router = useRouter();
  const searchParams = useSearchParams();
  const redirectTarget = getSafeRedirectPath(searchParams?.get("redirect") || null);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!loading && user) {
      if (user.mustChangePassword) {
        router.push("/change-password");
      } else {
        router.push(redirectTarget);
      }
    }
  }, [user, loading, router, redirectTarget]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password.trim()) {
      toast.error("Vui lòng nhập tên đăng nhập và mật khẩu!");
      return;
    }

    setSubmitting(true);
    try {
      const res = await login({ username: username.trim(), password: password.trim() });
      if (res?.mustChangePassword) {
        router.push("/change-password");
      } else {
        router.push(redirectTarget);
      }
    } catch {
      // Toast error handled in AuthContext
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSuccess = async (credential?: string) => {
    if (!credential) {
      toast.error("Không nhận được mã xác thực từ Google!");
      return;
    }
    setSubmitting(true);
    try {
      const res = await loginWithGoogle(credential);
      if (res?.token) {
        if (res.mustChangePassword) {
          router.push("/change-password");
        } else {
          router.push(redirectTarget);
        }
      }
    } catch {
      // Toast error handled in AuthContext
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="w-full flex-1 flex items-center justify-center p-3 sm:p-4 relative overflow-hidden">
      
      {/* Ambient concert stage lighting background */}
      <div className="absolute top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[550px] h-[550px] bg-gradient-to-tr from-orange-500/12 to-amber-500/10 rounded-full blur-[130px] pointer-events-none" />
      <div className="absolute bottom-1/4 left-1/3 -translate-x-1/2 w-[400px] h-[400px] bg-gradient-to-tr from-amber-500/8 to-rose-500/5 rounded-full blur-[100px] pointer-events-none" />

      {/* 🍏 iOS / OneUI Fluid Frosted Glass Login Sheet */}
      <div className="w-full max-w-md ui-card p-5 sm:p-6 space-y-4 relative z-10 my-auto shadow-[0_20px_50px_-15px_rgba(242,112,36,0.15)] rounded-3xl">
        
        {/* Brand Header */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#F27024] via-[#FA8C16] to-[#EA580C] flex items-center justify-center text-white mx-auto shadow-md shadow-orange-500/25 border border-white/30">
            <Music size={22} />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 uppercase">Đăng Nhập</h1>
            <p className="text-xs text-slate-500 font-medium mt-0.5">Hệ thống quản lý FPTU Band</p>
          </div>
        </div>

        {/* Login Form */}
        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div className="space-y-1.5 text-left">
            <label className="block text-xs font-bold text-slate-700">
              Tên đăng nhập hoặc Email
            </label>
            <div className="relative flex items-center">
              <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400">
                <User size={18} />
              </div>
              <input
                type="text"
                required
                className="ui-input w-full pl-11 pr-4 py-2.5 text-sm font-medium"
                placeholder="Username hoặc email..."
                value={username}
                onChange={e => setUsername(e.target.value)}
                autoComplete="username"
              />
            </div>
          </div>

          <div className="space-y-1.5 text-left">
            <div className="flex justify-between items-center">
              <label className="block text-xs font-bold text-slate-700">
                Mật khẩu
              </label>
            </div>
            <div className="relative flex items-center">
              <div className="absolute left-3.5 flex items-center pointer-events-none text-slate-400">
                <Lock size={18} />
              </div>
              <input
                type={showPassword ? "text" : "password"}
                required
                className="ui-input w-full pl-11 pr-11 py-2.5 text-sm font-medium"
                placeholder="••••••••"
                value={password}
                onChange={e => setPassword(e.target.value)}
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3.5 flex items-center justify-center text-slate-400 hover:text-slate-600 transition p-1 cursor-pointer"
                tabIndex={-1}
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="ui-button-primary w-full flex items-center justify-center gap-2 mt-2 py-2.5 text-sm"
          >
            {submitting ? (
              <>
                <Loader className="animate-spin" size={16} /> Đang xác thực...
              </>
            ) : (
              <>
                Đăng nhập <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>

        {GOOGLE_CLIENT_ID && (
          <div className="space-y-3 pt-1">
            <div className="relative flex items-center justify-center">
              <div className="w-full border-t border-slate-200" />
              <span className="absolute bg-white/95 px-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Hoặc tiếp tục với
              </span>
            </div>
            <div className="w-full flex justify-center overflow-hidden">
              <GoogleLogin
                onSuccess={(credentialResponse) => {
                  handleGoogleSuccess(credentialResponse.credential);
                }}
                onError={() => {
                  toast.error("Đăng nhập Google bị hủy hoặc gặp lỗi!");
                }}
                shape="pill"
                size="large"
                theme="outline"
                text="signin_with"
              />
            </div>
          </div>
        )}

        {/* Register Link */}
        <div className="text-center text-xs font-medium text-slate-500 pt-3 border-t border-slate-100">
          Chưa có tài khoản?{" "}
          <Link href="/register" className="text-[#F27024] hover:text-orange-700 font-bold underline ml-1">
            Đăng ký ngay
          </Link>
        </div>

      </div>
    </div>
  );
}

export default function Login() {
  return (
    <React.Suspense
      fallback={
        <div className="w-full flex-1 flex items-center justify-center p-8">
          <Loader className="animate-spin text-[#F27024]" size={32} />
        </div>
      }
    >
      <LoginContent />
    </React.Suspense>
  );
}
