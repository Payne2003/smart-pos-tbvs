import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Database, FlaskConical, Lock, ShieldCheck, User } from 'lucide-react';
import { api, resolveMediaUrl, setAuthToken } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, BrandLogo, Button, Card, Input } from '@renderer/components/ui/Primitives';
import type { AuthUser, StoreSettings } from '@shared/types';

export const LoginPage: React.FC = () => {
  const { health, settings, setAuth, setSettings, addToast } = useAppStore();
  const isDemo = health?.profileMode === 'demo';

  const [username, setUsername] = useState(isDemo ? 'admin' : '');
  const [password, setPassword] = useState(isDemo ? 'admin123' : '');
  const [loading, setLoading] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setLoading(true);
    try {
      const res = await api.post<{ token: string; user: AuthUser; settings: StoreSettings }>('/api/auth/login', {
        username: username.trim(),
        password,
      });
      setAuthToken(res.token);
      setSettings(res.settings);
      setAuth(res.user, res.settings);
      addToast({ type: 'success', title: `Xin chào, ${res.user.full_name}` });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Đăng nhập thất bại',
        message: err instanceof Error ? err.message : 'Vui lòng kiểm tra lại tài khoản và mật khẩu.',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchMode = async (mode: 'production' | 'demo') => {
    try {
      if (window.smartpos) {
        await window.smartpos.switchProfileMode(mode);
      } else {
        await api.post('/api/system/switch-profile', { mode });
      }
      window.location.reload();
    } catch (err) {
      addToast({ type: 'error', title: 'Lỗi chuyển chế độ dữ liệu', message: String(err) });
    }
  };

  const logoSrc = resolveMediaUrl(settings?.logo_path);

  return (
    <div className="h-screen w-screen bg-background flex items-center justify-center p-6">
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2 }}
        className="w-full max-w-md space-y-4"
      >
        <Card className="p-7 space-y-6">
          <div className="flex flex-col items-center text-center gap-3">
            {logoSrc ? (
              <img src={logoSrc} alt="Logo" className="h-14 w-14 rounded-xl object-contain border border-border" />
            ) : (
              <BrandLogo size={48} compact />
            )}
            <div>
              <h1 className="text-xl font-bold text-ink">{settings?.store_name || 'SMART POS'}</h1>
              <p className="text-xs text-ink-secondary mt-0.5">Đăng nhập nhân viên để bắt đầu làm việc</p>
            </div>
            <div className="flex items-center gap-2">
              <Badge tone="success"><Database className="w-3 h-3" /> SQLite Nội bộ sẵn sàng</Badge>
              {isDemo && <Badge tone="warning"><FlaskConical className="w-3 h-3" /> Dữ liệu mẫu</Badge>}
            </div>
          </div>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-ink-secondary block mb-1">Tên đăng nhập</label>
              <div className="relative">
                <User className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="pl-9 h-12 text-base"
                  placeholder="Nhập tên tài khoản"
                  autoFocus
                />
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-ink-secondary block mb-1">Mật khẩu</label>
              <div className="relative">
                <Lock className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-9 h-12 text-base"
                  placeholder="Nhập mật khẩu"
                />
              </div>
            </div>
            <Button type="submit" variant="primary" size="touch" className="w-full" disabled={loading}>
              <ShieldCheck className="w-5 h-5" />
              {loading ? 'Đang xác thực...' : 'Đăng nhập vào hệ thống'}
            </Button>
          </form>

          {isDemo && (
            <div className="p-3.5 rounded-lg bg-warning-soft border border-amber-300 text-xs text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-bold">Tài khoản trải nghiệm dữ liệu mẫu:</div>
              <div>Chủ showroom: <code>admin</code> / <code>admin123</code> (PIN duyệt: <code>1234</code>)</div>
              <div>Thu ngân: <code>thungan</code> / <code>123456</code> • Thủ kho: <code>kho</code> / <code>123456</code></div>
            </div>
          )}

          <div className="pt-3 border-t border-border flex items-center justify-between text-xs">
            <span className="text-ink-secondary">
              Toàn vẹn DB: <strong className={health?.dbIntegrityOk ? 'text-success' : 'text-danger'}>{health?.dbIntegrityOk ? 'Đạt chuẩn' : 'Cần kiểm tra'}</strong>
            </span>
            {isDemo ? (
              <button onClick={() => handleSwitchMode('production')} className="text-primary font-semibold hover:underline">
                Về dữ liệu kinh doanh thật
              </button>
            ) : (
              <button onClick={() => handleSwitchMode('demo')} className="text-primary font-semibold hover:underline">
                Mở chế độ dữ liệu mẫu
              </button>
            )}
          </div>
        </Card>
      </motion.div>
    </div>
  );
};
