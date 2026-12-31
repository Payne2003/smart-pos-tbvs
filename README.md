# SMART POS — Phần mềm quản lý bán hàng thiết bị vệ sinh chuyên nghiệp

**SMART POS** là phần mềm POS Desktop chạy **100% offline trên Windows 10/11 x64**, thiết kế chuyên sâu cho showroom và doanh nghiệp nhỏ kinh doanh thiết bị vệ sinh, thiết bị phòng tắm, sen vòi, bồn cầu, lavabo, tủ chậu, gương, bình nóng lạnh và phụ kiện lắp đặt.

## Điểm nổi bật kiến trúc

- **100% Offline, độc lập hoàn toàn**: Không cần VPS, không phụ thuộc Cloud, không cần tên miền, không cần Internet khi bán hàng, không cần người dùng cài Node.js, database hay Docker.
- **Đóng gói 1 file duy nhất `SmartPOS-Setup.exe`**: Cài đặt bằng NSIS Installer có giao diện tiếng Việt, tự khởi động cùng Windows, thu gọn xuống System Tray, khóa 1 phiên chạy duy nhất chống xung đột dữ liệu.
- **Dữ liệu tách biệt tại `%LOCALAPPDATA%\SmartPOS\`**: Giữ nguyên dữ liệu khi cập nhật phiên bản; không lưu database trong `Program Files`, không lưu dữ liệu nghiệp vụ chính trong `localStorage`.
- **Chế độ Dữ liệu mẫu tách biệt hoàn toàn**: Trải nghiệm đầy đủ showroom mẫu tại `%LOCALAPPDATA%\SmartPOS\demo\` mà tuyệt đối không trộn với dữ liệu kinh doanh thật.
- **Nghiệp vụ chuyên sâu thiết bị vệ sinh** (đầy đủ 12 nhánh từ sơ đồ `Ke-hoach-POS-Thiet-bi-ve-sinh.mm`):
  - Bán hàng POS cảm ứng 60/40, quét mã vạch USB liên tục, mở nhiều hóa đơn song song tự động lưu SQLite chống mất điện, phím tắt `F2/F3/F4/F6/F8/F9/ESC`, bàn phím số cảm ứng.
  - Báo giá A4/PDF chia theo từng phòng có ảnh & logo, chốt đơn & nhận cọc tách riêng công nợ, giữ hàng, giao hàng nhiều đợt & cấn cọc tự động (kiểm chứng trọn vẹn kịch bản đơn mẫu 2 phòng tắm 11 triệu đồng).
  - Bộ combo ghép (trừ chính xác từng linh kiện, chặn bán khi thiếu linh kiện) vs Bộ nguyên hộp (trừ 1 mã); gợi ý phụ kiện tương thích (xi phông, dây cấp, van khóa).
  - 9 bảng giá theo thứ tự ưu tiên chuẩn, cập nhật hàng loạt có làm tròn & lịch hiệu lực, khôi phục bảng giá cũ, chặn bán dưới giá sàn cần quản lý duyệt bằng PIN/mật khẩu, phân biệt rõ tỷ lệ lãi/giá vốn (Markup) và biên lợi nhuận gộp/doanh thu (Margin).
  - Kho đa phân khu (Đạt chuẩn, Trưng bày, Hàng lỗi, Chờ kiểm tra, Bảo hành), thẻ kho truy ngược từng chứng từ, chuyển kho 2 bước, kiểm kê, phiếu hủy nứt vỡ sứ kèm ảnh.
  - Thanh toán tiền mặt, chuyển khoản VietQR EMVCo tạo offline (xác nhận thủ công chống giả lập), thẻ, kết hợp, công nợ khách/NCC, sổ quỹ và chốt ca tự động sao lưu.
  - Bảo hành tra cứu theo SĐT / Serial, lắp đặt & nghiệm thu vật tư phát sinh, phân quyền 8 vai trò (ẩn giá vốn/lợi nhuận/doanh thu toàn cửa hàng), nhật ký kiểm toán.

## Cấu trúc mã nguồn

```text
├── src/
│   ├── shared/       # Kiểu dữ liệu, công thức nghiệp vụ, VietQR offline, ma trận phân quyền
│   ├── server/       # Máy chủ Fastify (bind 127.0.0.1), SQLite better-sqlite3 WAL, services, routes
│   ├── electron/     # Electron Main (Tray, Auto-launch, Printing, PDF, IPC), Preload sandbox
│   └── renderer/     # React 19 + TypeScript strict + Tailwind + Motion + Apache ECharts + TanStack
├── tests/            # Unit & Integration tests (Vitest)
├── scripts/          # Build backend, tạo icon, tạo Excel mẫu, benchmark 50k/100k/20k
├── samples/          # File Excel mẫu nhập sản phẩm & kết quả benchmark thực tế
└── release/          # File đóng gói SmartPOS-Setup.exe
```

## Lệnh phát triển & đóng gói

```powershell
npm install              # Cài dependencies phát triển
npm run typecheck        # Kiểm tra TypeScript strict
npm test                 # Chạy toàn bộ unit & integration tests
npm run bench            # Benchmark thực tế 50.000 SP / 20.000 KH / 100.000 HĐ
npm run build            # Build Frontend (Vite) + Backend & Electron (esbuild)
npm run dist:win         # Đóng gói SmartPOS-Setup.exe (NSIS x64)
```

## Danh mục tài liệu đi kèm

- [ARCHITECTURE.md](./ARCHITECTURE.md) — Kiến trúc hệ thống & bảo mật nội bộ
- [DATABASE.md](./DATABASE.md) — Thiết kế cơ sở dữ liệu SQLite (35 bảng, WAL, indexes, sao lưu)
- [FEATURES.md](./FEATURES.md) — Ma trận đối chiếu toàn bộ yêu cầu sơ đồ `.mm` & 22 mục
- [TEST_REPORT.md](./TEST_REPORT.md) — Báo cáo kiểm thử, benchmark thực tế & danh sách hạn chế
- [BUILD_WINDOWS.md](./BUILD_WINDOWS.md) — Hướng dẫn đóng gói Windows Installer `SmartPOS-Setup.exe`
- [USER_GUIDE_VI.md](./USER_GUIDE_VI.md) — Hướng dẫn sử dụng, sao lưu, phục hồi & chuyển sang máy POS mới
- [PROGRESS.md](./PROGRESS.md) — Nhật ký tiến độ từng giai đoạn triển khai
