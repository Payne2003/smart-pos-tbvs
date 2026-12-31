# HƯỚNG DẪN BUILD & ĐÓNG GÓI WINDOWS INSTALLER (`BUILD_WINDOWS.md`)

## 1. Yêu cầu trên máy lập trình (Build machine)

> Lưu ý: Người dùng cuối trên máy POS **KHÔNG cần** cài bất kỳ công cụ nào dưới đây — chỉ cần chạy duy nhất `SmartPOS-Setup.exe`.

- Windows 10/11 x64
- Node.js 20+ hoặc 22+
- Visual Studio Build Tools 2022 (Desktop development with C++) + Windows SDK (để `electron-builder` biên dịch/nạp native binding `better-sqlite3` tương thích đúng ABI Electron)

## 2. Các bước build sạch & đóng gói `SmartPOS-Setup.exe`

```powershell
# Bước 1: Cài toàn bộ thư viện
npm install

# Bước 2: Tạo bộ icon thương hiệu SMART POS (build/icon.png & build/icon.ico)
node scripts/generate-icons.mjs

# Bước 3: Kiểm tra TypeScript strict & chạy kiểm thử tự động
npm run typecheck
npm test

# Bước 4: Build giao diện Vite (đóng gói sẵn font Be Vietnam Pro offline) & Backend/Electron (esbuild)
npm run build

# Bước 5: Đóng gói file cài đặt Windows NSIS x64 duy nhất
npm run dist:win
```

File đầu ra được tạo tại:
- `release/SmartPOS-Setup.exe`

## 3. Cấu hình NSIS Installer (`electron-builder.yml`)

- Hỗ trợ ngôn ngữ cài đặt **Tiếng Việt (`vi_VN`)** và Tiếng Anh (`en_US`).
- Cho phép người dùng chọn thư mục cài đặt (`allowToChangeInstallationDirectory: true`).
- Tự động tạo Shortcut trên Desktop và Start Menu (`SMART POS`).
- **`deleteAppDataOnUninstall: false`**: Gỡ cài đặt hoặc nâng cấp phiên bản mới **tuyệt đối giữ nguyên dữ liệu** trong `%LOCALAPPDATA%\SmartPOS\`.
- Đóng gói đầy đủ `better-sqlite3` native binary trong `asarUnpack` tương thích đúng phiên bản Electron 35.

## 4. Lưu ý chuyển đổi native ABI khi vừa chạy test Node vừa chạy Electron

- `electron-builder` tự động rebuild `better-sqlite3` cho Electron ABI khi chạy `npm run dist:win`.
- Nếu sau khi build Electron bạn muốn chạy lại `npm test` dưới Node.js hệ thống, chạy nhanh:
  ```powershell
  npm run rebuild:node
  npm test
  ```
