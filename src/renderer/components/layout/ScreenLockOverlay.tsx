import React, { useState } from 'react';
import { Lock, Unlock } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { BrandLogo, Button, Card, Input } from '@renderer/components/ui/Primitives';

export const ScreenLockOverlay: React.FC<{ locked: boolean; onUnlocked: () => void }> = ({ locked, onUnlocked }) => {
  const { user, addToast } = useAppStore();
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);

  if (!locked || !user) return null;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secret.trim()) return;
    setBusy(true);
    try {
      await api.post('/api/auth/unlock', { secret });
      setSecret('');
      onUnlocked();
    } catch {
      addToast({ type: 'error', title: 'Mật khẩu hoặc mã PIN mở khóa không đúng' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
      <Card className="w-full max-w-sm p-6 space-y-5 text-center">
        <div className="flex flex-col items-center gap-2">
          <BrandLogo size={42} compact />
          <div className="w-11 h-11 rounded-full bg-primary-50 text-primary flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <h2 className="text-base font-bold text-ink">Màn hình đang khóa bảo vệ dữ liệu</h2>
          <p className="text-xs text-ink-secondary">
            Tài khoản: <strong className="text-ink">{user.full_name}</strong> ({user.role_name})
          </p>
        </div>
        <form onSubmit={handleUnlock} className="space-y-3">
          <Input
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder="Nhập mật khẩu hoặc mã PIN để mở khóa..."
            className="h-12 text-center text-base"
            autoFocus
          />
          <Button type="submit" variant="primary" size="touch" className="w-full" disabled={busy}>
            <Unlock className="w-4 h-4" /> {busy ? 'Đang kiểm tra...' : 'Mở khóa tiếp tục bán hàng'}
          </Button>
        </form>
      </Card>
    </div>
  );
};
