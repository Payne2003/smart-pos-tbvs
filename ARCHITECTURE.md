# KIẾN TRÚC HỆ THỐNG SMART POS (`ARCHITECTURE.md`)

## 1. Tổng quan kiến trúc Desktop Offline 3 lớp

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                    MÁY POS WINDOWS 10/11 x64 (100% OFFLINE)             │
│                                                                         │
│  ┌───────────────────────────────┐   IPC giới hạn (contextIsolation)    │
│  │ Electron Renderer (Chromium)  │ ◄──────────────────────────────────► │
│  │ React 19 + TS + Tailwind      │   ┌───────────────────────────────┐  │
│  │ Zustand + TanStack + ECharts  │   │ Electron Main Process         │  │
│  │ Font Be Vietnam Pro đóng gói  │   │ - Single Instance Lock        │  │
│  └──────────────┬────────────────┘   │ - System Tray & Auto-Launch   │  │
│                 │ HTTP 127.0.0.1     │ - Print K80/K58/A4/Label/PDF  │  │
│                 │ + X-SmartPOS-Session│ - Customer Secondary Display │  │
│                 │ + Bearer Token     └──────────────┬────────────────┘  │
│                 ▼                                   │ utilityProcess    │
│  ┌──────────────────────────────────────────────────▼────────────────┐  │
│  │ Máy chủ nội bộ Node.js + Fastify (chạy ẩn, KHÔNG mở cửa sổ CMD)   │  │
│  │ Bind duy nhất 127.0.0.1:<ephemeral-port>                          │  │
│  │ Zod validation • RBAC middleware • Idempotency • Audit Logger     │  │
│  └──────────────────────────────┬────────────────────────────────────┘  │
│                                 │ better-sqlite3 (WAL + FK + Tx)        │
│                                 ▼                                       │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │ %LOCALAPPDATA%\SmartPOS\                                          │  │
│  │ ├── database\smartpos.db  (Dữ liệu kinh doanh thật)               │  │
│  │ ├── demo\database\smartpos.db (Chế độ mẫu tách biệt hoàn toàn)    │  │
│  │ ├── backups\  (ZIP gồm SQLite Backup API snapshot + ảnh + config) │  │
│  │ ├── products\ (Ảnh sản phẩm, ảnh nứt vỡ, ảnh giao hàng)           │  │
│  │ ├── invoices\ (PDF báo giá, phiếu đối chiếu xuất ra)              │  │
│  │ ├── reports\  • logs\ • settings\ (Logo cửa hàng)                 │  │
│  │ └─────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

## 2. Quy trình khởi động tự động trên Windows

1. Người dùng đăng nhập Windows → Windows Login Item tự khởi chạy `SMART POS.exe` (tùy bật/tắt trong Cài đặt).
2. Electron Main gọi `app.requestSingleInstanceLock()`. Nếu đã có phiên đang chạy, tự động hiển thị cửa sổ hiện tại để tránh xung đột dữ liệu.
3. Electron Main tạo khóa ngẫu nhiên 256-bit `sessionSecret` cho phiên chạy và khởi chạy máy chủ Fastify ẩn thông qua `Electron.utilityProcess.fork('dist-server/server.cjs')` (không hiện cửa sổ CMD).
4. Máy chủ nội bộ mở SQLite với `WAL`, `foreign_keys=ON`, kiểm tra `PRAGMA integrity_check`, sao lưu `pre-upgrade` nếu có migration mới, áp dụng migrations trong transaction.
5. Khi máy chủ báo `ready` kèm cổng localhost `127.0.0.1:<port>`, Electron mở cửa sổ chính và truyền `{ baseUrl, sessionSecret }` xuống Renderer duy nhất qua Preload IPC.
6. Nếu là lần cài đặt đầu tiên → hiển thị **Setup Wizard 10 bước**; nếu đã thiết lập → hiển thị **Màn hình đăng nhập nhân viên**.

## 3. Cơ chế bảo mật bắt buộc

- **Cô lập Electron Renderer**: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`, khóa `setWindowOpenHandler(() => ({ action: 'deny' }))`, thiết lập CSP chặn toàn bộ nguồn mạng bên ngoài.
- **Khóa mạng nội bộ**: Fastify chỉ lắng nghe `127.0.0.1`, không bind `0.0.0.0`, không mở cổng ra mạng LAN hay Internet.
- **Chống truy cập API từ website bên ngoài**: Mọi endpoint nghiệp vụ bắt buộc phải gửi header `X-SmartPOS-Session` khớp với khóa 256-bit ngẫu nhiên của phiên Electron hiện tại + CORS whitelist chỉ chấp nhận origin nội bộ.
- **Xác thực & Phân quyền 2 tầng (Backend + Frontend)**:
  - Mật khẩu nhân viên và mã PIN quản lý được băm bằng `crypto.scryptSync` + salt ngẫu nhiên 16 byte, so sánh bằng `crypto.timingSafeEqual`.
  - Mọi route nhạy cảm kiểm tra quyền tại middleware `ctx.requirePermission(...)` trước khi xử lý; từ chối truy cập trả `403 FORBIDDEN` và ghi vào `audit_logs`.
  - Tự động ẩn `cost_price`, `purchase_price`, `gross_profit` trong JSON trả về nếu tài khoản không có quyền `sensitive.view_cost_price` / `sensitive.view_profit`.
- **Chống ghi nhận trùng & tính nguyên tử (ACID)**:
  - Toàn bộ giao dịch bán hàng, đặt cọc, giao từng đợt, thu nợ, nhập kho, đổi trả chạy trong `db.transaction(...)` của SQLite.
  - Hỗ trợ `idempotency_key` (`UNIQUE` trên `sales_orders` và `payments`) ngăn bấm đúp thanh toán hoặc xác nhận chuyển khoản lặp.
  - Không xóa vĩnh viễn chứng từ đã chốt: hủy hóa đơn dùng hàm `voidOrder` tạo bút toán đảo tồn kho, đảo công nợ và lưu dấu vết kiểm toán.

## 4. Thiết kế thiết bị ngoại vi & In ấn

- **Máy in K80 / K58 / A4 / Tem mã vạch**: Kết xuất HTML tiếng Việt UTF-8 sạch sẽ vào `BrowserWindow` ẩn của Electron Main, hỗ trợ chọn máy in Windows cụ thể, in trực tiếp (`silent: true`) hoặc hiện hộp thoại chọn máy in, và xuất file PDF trực tiếp (`printToPDF`) cho Báo giá A4.
- **Chịu lỗi máy in**: Giao dịch bán hàng luôn được commit vào SQLite **trước** khi gọi lệnh in; lỗi máy in mất kết nối chỉ hiện cảnh báo, tuyệt đối không làm mất đơn hàng. In lại chỉ tăng `print_count` và tự động gắn dấu `"*** BẢN IN LẠI ***"`.
- **Máy quét mã vạch USB (HID)**: Tự động bắt mã khi nhấn Enter tại ô tìm kiếm POS, không chặn luồng quét liên tục.
- **Màn hình phụ khách hàng**: Tự động nhận diện màn hình thứ hai qua `screen.getAllDisplays()` và đồng bộ trực tiếp giỏ hàng, tổng tiền, tiền thừa và mã VietQR.
