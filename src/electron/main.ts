import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
  utilityProcess,
  type UtilityProcess,
} from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { getBaseDataDir } from '../server/db/paths';

// Enforce single instance (Section 01: avoid database conflicts)
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let customerWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverProc: UtilityProcess | null = null;
let isQuitting = false;

const sessionSecret = crypto.randomBytes(32).toString('hex');
let serverBaseUrl = 'http://127.0.0.1:38471';
let currentProfileMode: 'production' | 'demo' = 'production';

function getAppRoot(): string {
  return app.getAppPath();
}

function getUnpackedPath(...segments: string[]): string {
  const root = getAppRoot();
  const unpackedRoot = root.includes('app.asar')
    ? root.replace('app.asar', 'app.asar.unpacked')
    : root;
  return path.join(unpackedRoot, ...segments);
}

function getIconPath(): string {
  const p = path.join(getAppRoot(), 'build', 'icon.png');
  if (fs.existsSync(p)) return p;
  return getUnpackedPath('build', 'icon.png');
}

async function startLocalServer(profileMode: 'production' | 'demo'): Promise<string> {
  if (serverProc) {
    try {
      serverProc.postMessage({ type: 'shutdown' });
      serverProc.kill();
    } catch {
      // ignore
    }
    serverProc = null;
  }

  const serverEntry = getUnpackedPath('dist-server', 'server.cjs');
  const devPort = process.env.SMARTPOS_DEV_SERVER_URL;
  if (devPort) {
    serverBaseUrl = devPort;
    return serverBaseUrl;
  }

  return new Promise((resolve, reject) => {
    const child = utilityProcess.fork(serverEntry, [], {
      env: {
        ...process.env,
        SMARTPOS_PORT: '0', // Ephemeral free localhost port on 127.0.0.1
        SMARTPOS_SESSION_SECRET: sessionSecret,
        SMARTPOS_PROFILE: profileMode,
      },
      stdio: 'pipe',
    });
    serverProc = child;

    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Máy chủ nội bộ SMART POS khởi động quá thời gian cho phép.'));
      }
    }, 15000);

    child.on('message', (msg: { type?: string; address?: string; port?: number }) => {
      if (msg?.type === 'ready' && msg.port && !settled) {
        settled = true;
        clearTimeout(timeout);
        serverBaseUrl = `http://127.0.0.1:${msg.port}`;
        resolve(serverBaseUrl);
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      console.error('[Server STDERR]', chunk.toString());
    });

    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(new Error(`Máy chủ nội bộ thoát sớm với mã lỗi ${code}`));
      }
    });
  });
}

function createMainWindow(): void {
  const icon = nativeImage.createFromPath(getIconPath());
  mainWindow = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 700,
    title: 'SMART POS — Quản lý bán hàng thiết bị vệ sinh',
    icon,
    backgroundColor: '#F4F7FB',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.maximize();
    mainWindow?.show();
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });

  // Security: prevent external navigation or popup hijacking
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedDev = process.env.VITE_DEV_SERVER_URL;
    const isLocalFile = targetUrl.startsWith('file://');
    const isAllowedDev = Boolean(allowedDev && targetUrl.startsWith(allowedDev));
    if (!isLocalFile && !isAllowedDev) {
      event.preventDefault();
    }
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(getAppRoot(), 'dist-renderer', 'index.html'));
  }
}

function createTray(): void {
  const icon = nativeImage.createFromPath(getIconPath()).resize({ width: 16, height: 16 });
  tray = new Tray(icon);
  tray.setToolTip('SMART POS — Hệ thống bán hàng thiết bị vệ sinh');

  const menu = Menu.buildFromTemplate([
    {
      label: 'Mở SMART POS',
      click: () => {
        mainWindow?.show();
        mainWindow?.focus();
      },
    },
    {
      label: 'Mở màn hình phụ khách hàng',
      click: () => {
        openCustomerDisplayWindow();
      },
    },
    { type: 'separator' },
    {
      label: 'Thu gọn xuống khay hệ thống',
      click: () => mainWindow?.hide(),
    },
    {
      label: 'Thoát hoàn toàn SMART POS',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(menu);
  tray.on('click', () => {
    if (mainWindow?.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow?.show();
      mainWindow?.focus();
    }
  });
}

function openCustomerDisplayWindow(): void {
  if (customerWindow && !customerWindow.isDestroyed()) {
    customerWindow.show();
    customerWindow.focus();
    return;
  }
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const external = displays.find((d) => d.id !== primary.id);
  const bounds = external
    ? external.bounds
    : { x: primary.bounds.x + 120, y: primary.bounds.y + 80, width: 960, height: 640 };

  customerWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    fullscreen: Boolean(external),
    title: 'SMART POS — Màn hình hiển thị khách hàng',
    autoHideMenuBar: true,
    backgroundColor: '#FFFFFF',
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  const initialHtml = buildCustomerDisplayHtml({
    storeName: 'SMART POS',
    items: [],
    total: 0,
    paid: 0,
    change: 0,
    message: 'Kính chào Quý khách!',
  });
  void customerWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(initialHtml)}`);
  customerWindow.on('closed', () => {
    customerWindow = null;
  });
}

function buildCustomerDisplayHtml(data: {
  storeName?: string;
  items?: Array<{ name: string; qty: number; price: number; total: number }>;
  total?: number;
  paid?: number;
  change?: number;
  qrDataUrl?: string;
  message?: string;
}): string {
  const fmt = (n = 0) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')} ₫`;
  const rows = (data.items || [])
    .map(
      (i) =>
        `<tr><td style="padding:10px 8px;border-bottom:1px solid #E2E8F0;font-weight:500">${i.name}</td><td style="padding:10px 8px;border-bottom:1px solid #E2E8F0;text-align:center">${i.qty}</td><td style="padding:10px 8px;border-bottom:1px solid #E2E8F0;text-align:right;font-variant-numeric:tabular-nums">${fmt(i.total)}</td></tr>`
    )
    .join('');

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    body{font-family:'Segoe UI',sans-serif;margin:0;background:#F4F7FB;color:#172033;display:flex;flex-direction:column;height:100vh}
    header{background:#0866E8;color:#fff;padding:20px 28px;display:flex;justify-content:space-between;align-items:center}
    main{flex:1;display:flex;gap:24px;padding:24px;overflow:hidden}
    .left{flex:1;background:#fff;border-radius:14px;padding:20px;box-shadow:0 4px 12px rgba(0,0,0,.05);overflow:auto}
    .right{width:340px;background:#fff;border-radius:14px;padding:24px;display:flex;flex-direction:column;justify-content:space-between;box-shadow:0 4px 12px rgba(0,0,0,.05)}
    table{width:100%;border-collapse:collapse;font-size:17px}
    .total{font-size:34px;font-weight:700;color:#0866E8;font-variant-numeric:tabular-nums}
  </style></head><body>
    <header><div style="font-size:24px;font-weight:700">${data.storeName || 'SMART POS'}</div><div>${data.message || 'Cảm ơn Quý khách!'}</div></header>
    <main>
      <div class="left"><table><thead><tr style="color:#64748B;text-align:left"><th>Sản phẩm</th><th style="text-align:center">SL</th><th style="text-align:right">Thành tiền</th></tr></thead><tbody>${rows || '<tr><td colspan="3" style="padding:40px;text-align:center;color:#64748B">Chưa có sản phẩm trong giỏ hàng</td></tr>'}</tbody></table></div>
      <div class="right">
        <div>
          <div style="color:#64748B;font-size:15px">TỔNG THANH TOÁN</div>
          <div class="total">${fmt(data.total || 0)}</div>
          <div style="margin-top:16px;display:flex;justify-content:space-between"><span>Khách đưa:</span><strong>${fmt(data.paid || 0)}</strong></div>
          <div style="margin-top:8px;display:flex;justify-content:space-between"><span>Tiền thừa:</span><strong style="color:#16A34A">${fmt(data.change || 0)}</strong></div>
        </div>
        ${data.qrDataUrl ? `<div style="text-align:center;margin-top:16px"><img src="${data.qrDataUrl}" style="width:220px;height:220px;border:1px solid #E2E8F0;border-radius:10px"/><div style="font-size:13px;color:#64748B;margin-top:6px">Quét mã VietQR để thanh toán</div></div>` : '<div style="text-align:center;color:#64748B;font-size:14px">SMART POS • Màn hình khách hàng</div>'}
      </div>
    </main>
  </body></html>`;
}

function registerIpcHandlers(): void {
  ipcMain.handle('smartpos:getServerConfig', async () => ({
    baseUrl: serverBaseUrl,
    sessionSecret,
    profileMode: currentProfileMode,
  }));

  ipcMain.handle('smartpos:switchProfileMode', async (_e, mode: 'production' | 'demo') => {
    currentProfileMode = mode;
    const res = await fetch(`${serverBaseUrl}/api/system/switch-profile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-SmartPOS-Session': sessionSecret,
      },
      body: JSON.stringify({ mode }),
    });
    if (!res.ok) throw new Error('Không thể chuyển chế độ dữ liệu.');
    return { ok: true, profileMode: currentProfileMode };
  });

  ipcMain.handle('smartpos:listPrinters', async () => {
    if (!mainWindow) return [];
    const list = await mainWindow.webContents.getPrintersAsync();
    return list.map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      isDefault: p.isDefault,
      status: p.status,
    }));
  });

  ipcMain.handle(
    'smartpos:printHtml',
    async (
      _e,
      options: { html: string; printerName?: string; silent?: boolean; pageSize?: '80mm' | '58mm' | 'A4' | 'label' }
    ) => {
      let printWin: BrowserWindow | null = null;
      try {
        printWin = new BrowserWindow({
          show: false,
          width: options.pageSize === 'A4' ? 820 : 340,
          height: 900,
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
        });
        await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(options.html)}`);

        const pageSizes: Record<string, { width: number; height: number } | 'A4'> = {
          '80mm': { width: 80000, height: 297000 },
          '58mm': { width: 58000, height: 297000 },
          label: { width: 50000, height: 30000 },
          A4: 'A4',
        };

        return await new Promise<{ ok: boolean; error?: string }>((resolve) => {
          printWin!.webContents.print(
            {
              silent: Boolean(options.silent),
              printBackground: true,
              deviceName: options.printerName || undefined,
              pageSize: pageSizes[options.pageSize || '80mm'] || 'A4',
              margins: { marginType: 'none' },
            },
            (success, failureReason) => {
              if (!success) {
                resolve({ ok: false, error: failureReason || 'Máy in không phản hồi hoặc người dùng đã hủy in.' });
              } else {
                resolve({ ok: true });
              }
            }
          );
        });
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Lỗi máy in.' };
      } finally {
        if (printWin && !printWin.isDestroyed()) {
          printWin.close();
        }
      }
    }
  );

  ipcMain.handle(
    'smartpos:exportPdf',
    async (_e, options: { html: string; defaultFilename: string }) => {
      let pdfWin: BrowserWindow | null = null;
      try {
        const saveRes = await dialog.showSaveDialog(mainWindow!, {
          title: 'Xuất file PDF chuyên nghiệp',
          defaultPath: path.join(getBaseDataDir(), 'invoices', options.defaultFilename),
          filters: [{ name: 'Tài liệu PDF', extensions: ['pdf'] }],
        });
        if (saveRes.canceled || !saveRes.filePath) {
          return { ok: false, error: 'Đã hủy lưu file PDF.' };
        }

        pdfWin = new BrowserWindow({
          show: false,
          width: 900,
          height: 1200,
          webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
        });
        await pdfWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(options.html)}`);
        const pdfData = await pdfWin.webContents.printToPDF({
          pageSize: 'A4',
          printBackground: true,
          margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
        });
        fs.writeFileSync(saveRes.filePath, pdfData);
        return { ok: true, filePath: saveRes.filePath };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : 'Không thể xuất PDF.' };
      } finally {
        if (pdfWin && !pdfWin.isDestroyed()) pdfWin.close();
      }
    }
  );

  ipcMain.handle('smartpos:openCashDrawer', async (_e, printerName?: string) => {
    if (!printerName || !printerName.trim()) {
      return {
        ok: false,
        message: 'Chưa chọn máy in hóa đơn nối ngăn kéo tiền (RJ11). Vui lòng cấu hình máy in nhiệt trong Cài đặt.',
      };
    }
    const cleanPrinter = printerName.trim();
    const cachedDllPath = path.join(os.tmpdir(), 'SmartPosRawPrinter_v1.dll');
    // Send genuine raw ESC/POS cash drawer kick pulse (27,112,0,25,250) via Win32 winspool.drv P/Invoke.
    // Passes printer name strictly via env var (zero PowerShell string interpolation) and caches compiled DLL on disk.
    return new Promise((resolve) => {
      const psScript = `
$ErrorActionPreference = 'Stop'
$printerName = $env:SMARTPOS_PRINTER_NAME
$dllPath = $env:SMARTPOS_RAW_DLL
$p = Get-Printer -Name $printerName -ErrorAction SilentlyContinue
if (-not $p) { Write-Output 'PRINTER_NOT_FOUND'; exit 0 }
if (Test-Path -LiteralPath $dllPath) {
  Add-Type -Path $dllPath
} else {
  $src = @"
using System;
using System.Runtime.InteropServices;
public class SmartPosRawPrinter {
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Ansi)]
  public class DOCINFOA {
    [MarshalAs(UnmanagedType.LPStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPStr)] public string pDataType;
  }
  [DllImport("winspool.drv", EntryPoint="OpenPrinterA", SetLastError=true, CharSet=CharSet.Ansi)]
  public static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", SetLastError=true)]
  public static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint="StartDocPrinterA", SetLastError=true, CharSet=CharSet.Ansi)]
  public static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOA di);
  [DllImport("winspool.drv", SetLastError=true)]
  public static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true)]
  public static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true)]
  public static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", SetLastError=true)]
  public static extern bool WritePrinter(IntPtr hPrinter, byte[] pBytes, int dwCount, out int dwWritten);
  public static bool SendKick(string printerName) {
    IntPtr hPrinter;
    if (!OpenPrinter(printerName, out hPrinter, IntPtr.Zero)) return false;
    try {
      var di = new DOCINFOA { pDocName = "SMART POS Drawer Kick", pDataType = "RAW" };
      if (!StartDocPrinter(hPrinter, 1, di)) return false;
      try {
        StartPagePrinter(hPrinter);
        byte[] kick = new byte[] { 0x1B, 0x70, 0x00, 0x19, 0xFA };
        int written;
        bool ok = WritePrinter(hPrinter, kick, kick.Length, out written);
        EndPagePrinter(hPrinter);
        return ok && written == kick.Length;
      } finally { EndDocPrinter(hPrinter); }
    } finally { ClosePrinter(hPrinter); }
  }
}
"@
  try {
    Add-Type -TypeDefinition $src -OutputAssembly $dllPath -OutputType Library
    Add-Type -Path $dllPath
  } catch {
    Add-Type -TypeDefinition $src
  }
}
$sent = [SmartPosRawPrinter]::SendKick($printerName)
if ($sent) { Write-Output 'DRAWER_KICKED' } else { Write-Output 'DRAWER_FAILED' }
`;
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        {
          timeout: 8000,
          env: {
            ...process.env,
            SMARTPOS_PRINTER_NAME: cleanPrinter,
            SMARTPOS_RAW_DLL: cachedDllPath,
          },
        },
        (err, stdout) => {
          if (err) {
            resolve({ ok: false, message: 'Không thể gửi lệnh ESC/POS qua Windows Print Spooler.' });
            return;
          }
          if (stdout.includes('PRINTER_NOT_FOUND')) {
            resolve({ ok: false, message: `Không tìm thấy máy in "${cleanPrinter}" trên máy Windows.` });
            return;
          }
          if (stdout.includes('DRAWER_KICKED')) {
            resolve({
              ok: true,
              message: `Đã gửi xung mở ngăn kéo ESC/POS (1B 70 00 19 FA) tới máy in "${cleanPrinter}" thành công.`,
            });
            return;
          }
          resolve({ ok: false, message: `Máy in "${cleanPrinter}" từ chối lệnh RAW ESC/POS hoặc đang offline.` });
        }
      );
    });
  });

  ipcMain.handle('smartpos:selectFolder', async (_e, defaultPath?: string) => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      defaultPath,
      properties: ['openDirectory', 'createDirectory'],
    });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });

  ipcMain.handle(
    'smartpos:selectFile',
    async (_e, filters?: Array<{ name: string; extensions: string[] }>) => {
      const res = await dialog.showOpenDialog(mainWindow!, {
        properties: ['openFile'],
        filters: filters ?? [{ name: 'Bản sao lưu SMART POS', extensions: ['zip'] }],
      });
      return res.canceled ? null : res.filePaths[0] ?? null;
    }
  );

  ipcMain.handle('smartpos:openFolderInExplorer', async (_e, targetPath: string) => {
    if (fs.existsSync(targetPath)) {
      await shell.openPath(targetPath);
    }
  });

  ipcMain.handle('smartpos:setAutoLaunch', async (_e, enabled: boolean) => {
    try {
      app.setLoginItemSettings({
        openAtLogin: enabled,
        path: process.execPath,
      });
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  ipcMain.handle('smartpos:getAutoLaunch', async () => {
    try {
      return app.getLoginItemSettings().openAtLogin;
    } catch {
      return false;
    }
  });

  ipcMain.handle('smartpos:getAppInfo', async () => ({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    dataDir: getBaseDataDir(),
  }));

  ipcMain.handle('smartpos:openCustomerDisplay', async () => {
    openCustomerDisplayWindow();
    return { ok: true };
  });

  ipcMain.handle('smartpos:updateCustomerDisplay', async (_e, payload: Record<string, unknown>) => {
    if (customerWindow && !customerWindow.isDestroyed()) {
      const html = buildCustomerDisplayHtml(payload as Parameters<typeof buildCustomerDisplayHtml>[0]);
      await customerWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    }
  });

  ipcMain.handle('smartpos:minimizeToTray', async () => {
    mainWindow?.hide();
  });
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  if (!process.env.VITE_DEV_SERVER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self' http://127.0.0.1:* data: blob:; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' http://127.0.0.1:* data: blob:; font-src 'self' data:; connect-src 'self' http://127.0.0.1:*;",
          ],
        },
      });
    });
  }
  registerIpcHandlers();
  try {
    await startLocalServer(currentProfileMode);
  } catch (err) {
    dialog.showErrorBox(
      'Lỗi khởi động SMART POS',
      `Không thể khởi động máy chủ nội bộ:\n${err instanceof Error ? err.message : String(err)}`
    );
    app.quit();
    return;
  }
  createMainWindow();
  createTray();
});

app.on('before-quit', () => {
  isQuitting = true;
  if (serverProc) {
    try {
      serverProc.postMessage({ type: 'shutdown' });
    } catch {
      // ignore
    }
  }
});

app.on('window-all-closed', () => {
  // Keep alive in tray unless user explicitly chose Quit
  if (isQuitting) {
    app.quit();
  }
});
