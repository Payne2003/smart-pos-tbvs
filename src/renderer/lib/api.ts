import type { DesktopBridge } from '@shared/types';

declare global {
  interface Window {
    smartpos?: DesktopBridge;
  }
}

let cachedConfig: { baseUrl: string; sessionSecret: string; profileMode: 'production' | 'demo' } | null = null;
let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export async function initApiConfig(): Promise<{ baseUrl: string; sessionSecret: string; profileMode: 'production' | 'demo' }> {
  if (window.smartpos) {
    cachedConfig = await window.smartpos.getServerConfig();
    return cachedConfig;
  }
  // Browser/Vite dev mode fallback
  cachedConfig = {
    baseUrl: 'http://127.0.0.1:38471',
    sessionSecret: 'smartpos-dev-local-secret',
    profileMode: 'production',
  };
  return cachedConfig;
}

export function getApiBaseUrl(): string {
  return cachedConfig?.baseUrl || 'http://127.0.0.1:38471';
}

export function resolveMediaUrl(relativeOrPath?: string | null): string {
  if (!relativeOrPath) return '';
  if (relativeOrPath.startsWith('http') || relativeOrPath.startsWith('data:')) return relativeOrPath;
  if (relativeOrPath.startsWith('/api/')) return `${getApiBaseUrl()}${relativeOrPath}`;
  return relativeOrPath;
}

export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export async function apiRequest<T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown
): Promise<T> {
  if (!cachedConfig) {
    await initApiConfig();
  }
  const headers: Record<string, string> = {
    'X-SmartPOS-Session': cachedConfig!.sessionSecret,
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${cachedConfig!.baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (!res.ok) {
    let errBody: { error?: string; message?: string; details?: unknown } = {};
    try {
      errBody = await res.json();
    } catch {
      // ignore non-json error
    }
    throw new ApiError(
      res.status,
      errBody.error || 'HTTP_ERROR',
      errBody.message || `Lỗi kết nối máy chủ nội bộ (HTTP ${res.status})`,
      errBody.details
    );
  }

  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string) => apiRequest<T>('GET', path),
  post: <T>(path: string, body?: unknown) => apiRequest<T>('POST', path, body),
  put: <T>(path: string, body?: unknown) => apiRequest<T>('PUT', path, body),
  delete: <T>(path: string) => apiRequest<T>('DELETE', path),

  async uploadFile(file: File, folder: 'products' | 'settings' = 'products'): Promise<{ relativeUrl: string; filename: string }> {
    if (!cachedConfig) await initApiConfig();
    const form = new FormData();
    form.append('file', file);
    const headers: Record<string, string> = {
      'X-SmartPOS-Session': cachedConfig!.sessionSecret,
    };
    if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
    const res = await fetch(`${cachedConfig!.baseUrl}/api/upload?folder=${folder}`, {
      method: 'POST',
      headers,
      body: form,
    });
    if (!res.ok) throw new Error('Tải tệp lên thất bại.');
    return res.json();
  },

  async downloadFile(path: string, filename: string): Promise<void> {
    if (!cachedConfig) await initApiConfig();
    const headers: Record<string, string> = {
      'X-SmartPOS-Session': cachedConfig!.sessionSecret,
    };
    if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
    const res = await fetch(`${cachedConfig!.baseUrl}${path}`, { headers });
    if (!res.ok) throw new Error('Không thể xuất file.');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
