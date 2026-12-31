# BÁO CÁO KIỂM THỬ & BENCHMARK THỰC TẾ SMART POS (`TEST_REPORT.md`)

**Ngày kiểm thử**: 31/12/2026  
**Môi trường kiểm thử**: Windows 11 x64 (`os=10.0.22621`), Node.js v22.23.5, Electron 35.7.5, SQLite `better-sqlite3` v11.8.1 (WAL mode)  
**Bản đóng gói kiểm chứng**: `release/SmartPOS-Setup.exe` (93.705.379 bytes ≈ 89,36 MB — bản Hardening `v1.0.2`)

---

## 1. Kết quả Typecheck, Build & Unit / Integration Tests

| Hạng mục kiểm tra | Công cụ / Lệnh | Kết quả thực tế |
|---|---|---|
| TypeScript Strict Check | `npm run typecheck` (`tsc --noEmit`) | **PASS (0 lỗi)** |
| Vite Production Bundle + Font offline | `npm run build:renderer` | **PASS** (đóng gói đầy đủ `@fontsource/be-vietnam-pro` tiếng Việt `woff2`/`woff`, không gọi CDN) |
| Electron & Fastify Backend Bundle | `npm run build:backend` | **PASS** (`dist-electron/main.cjs`, `preload.cjs`, `dist-server/server.cjs`) |
| Suite 1: Core Business & Mindmap 02 | `tests/core-business.test.ts` (6 tests) | **6/6 PASS** |
| Suite 2: Extended Section 21 Scenarios | `tests/extended-scenarios.test.ts` (6 tests) | **6/6 PASS** |
| Suite 3: Direct Core Service, Return Integrity & Exchange RBAC Unit Tests | `tests/services-unit.test.ts` (18 tests — phủ trực tiếp `inventory.service.ts`, `pricing.service.ts`, `sales.service.ts`, `settleExchangeExcess`, `backup.ts`, `scheduler.ts`, `paths.ts`, giới hạn trả hàng, duyệt hoàn tiền, đổi hàng nâng cấp/hạ cấp) | **18/18 PASS (Tổng 30/30 PASS)** |
| Playwright Electron Desktop E2E Smoke Test | `npm run test:electron` (`scripts/electron-smoke.mjs` trên `release/win-unpacked/SMART POS.exe` `v1.0.2`) | **PASS (20/20 màn hình render sạch, 0 `pageerror`, 0 HTTP `>= 400`, Electron CSP + ErrorBoundary + khóa/mở khóa + lọc NV Báo cáo + `PRAGMA integrity_check = ok`)** |
| Packaged Binary API & Native ABI Test | `release/win-unpacked/SMART POS.exe` (`ELECTRON_RUN_AS_NODE=1`) | **PASS** (`HEALTH_OK=true`, `INTEGRITY=true`, `UNLOCK_OK=true`, `52 permissions`, Electron 35 ABI `133` chuẩn) |
| Packaged Desktop GUI Full Launch | `release/win-unpacked/SMART POS.exe` | **PASS** (`ALIVE=True`, tự khởi chạy `utilityProcess` ẩn, tạo đủ 7 thư mục & `smartpos.db` trong **1.942 ms** — mục tiêu `< 5.000 ms`) |

---

## 2. Kết quả kiểm thử từng tình huống bắt buộc (Mục 21)

| # | Tình huống kiểm thử bắt buộc | Trạng thái | Phương pháp & Bằng chứng |
|---|---|---|---|
| 1 | Bán hàng khi không có Internet | **ĐẠT** | Máy chủ bind `127.0.0.1`, font & VietQR EMVCo & JsBarcode chạy 100% cục bộ không gọi mạng ngoài |
| 2 | Khởi động lại Windows / Tự khởi động | **ĐẠT (Cơ chế)** | Đã tích hợp `app.setLoginItemSettings({ openAtLogin: true })`, Single Instance Lock & System Tray; cần nghiệm thu thực tế trên máy POS vật lý sau reboot |
| 3 | Tắt ứng dụng đột ngột (Mất điện) | **ĐẠT** | SQLite WAL mode + giỏ hàng POS tự động lưu vào bảng `pos_draft_carts`; đã test mô phỏng reload DB từ ổ đĩa và khôi phục nguyên vẹn giỏ nháp theo SĐT |
| 4 | Quét liên tục nhiều sản phẩm | **ĐẠT** | Fast-path index `idx_products_barcode` đạt trung bình **2,16 ms** trên 50.000 mã; ô tìm kiếm tự xóa ngay sau Enter để nhận mã tiếp theo |
| 5 | Hai lần bấm thanh toán liên tiếp | **ĐẠT** | Đã test tự động gửi trùng `idempotencyKey` → trả `deduplicated: true`, không tạo hóa đơn thứ hai, tồn kho chỉ trừ đúng 1 lần |
| 6 | Thanh toán thiếu và ghi nợ | **ĐẠT** | Đã test hóa đơn 10tr trả 4tr → ghi nợ 6tr kèm ngày hẹn trả, cập nhật `debt_ledger` & kiểm tra hạn mức nợ |
| 7 | Nhận cọc và giao hàng nhiều đợt (Đơn mẫu 11tr — 2 phòng tắm) | **ĐẠT** | Đã test tự động toàn bộ 5 bước sơ đồ 02: Báo giá 11tr (không trừ tồn) → Cọc 3tr (giữ 2 mỗi loại, nợ=0) → Giao đợt 1 (xuất 1, cấn 3tr cọc, thu 2tr) → Giao đợt 2 + lắp 1tr (xuất 1, giữ=0, chuyển 4tr, nợ 2tr) → Thu nốt 2tr không trừ kho lại |
| 8 | Bán combo thiếu linh kiện | **ĐẠT** | Đã test tự động combo 2 món khi 1 linh kiện còn 1 chiếc nhưng đặt bán 2 bộ → chặn với mã `422 INSUFFICIENT_STOCK`; bán 1 bộ trừ đúng 1 mỗi linh kiện, không trừ hai lần |
| 9 | Trả một phần hóa đơn | **ĐẠT** | Đã test trả 1/2 sản phẩm theo giá ròng sau giảm 10% (3,6tr), định tuyến hàng vỡ sang phân khu `defective`; cố trả vượt số còn lại (2 > 1) bị chặn `400` |
| 10 | Thay đổi bảng giá | **ĐẠT** | Đã test tăng giá hàng loạt +10% → hóa đơn cũ giữ nguyên 2.000.000đ; bấm `rollback` khôi phục đúng giá cũ |
| 11 | Nhập Excel có mã trùng | **ĐẠT** | Đã test preview file chứa mã trùng trong DB và trùng trong file → phát hiện đúng `errorCount: 2`, `validRows: 1` trước khi duyệt |
| 12 | Nhân viên thao tác vượt quyền | **ĐẠT** | Đã test Thu ngân gọi `PUT /api/settings` → bị chặn `403 FORBIDDEN` & ghi nhật ký; `cost_price` bị ẩn khỏi API; giảm dưới giá sàn bị chặn `422 FLOOR_PRICE_VIOLATION` cho tới khi Chủ cửa hàng nhập PIN duyệt |
| 13 | Máy in mất kết nối | **ĐẠT (An toàn dữ liệu)** | Giao dịch bán hàng luôn commit SQLite trước khi in; hàm `printHtml` bắt lỗi an toàn không làm mất giao dịch; in lại gắn nhãn `BẢN IN LẠI` và không trừ kho lại |
| 14 | Phục hồi dữ liệu từ bản sao lưu | **ĐẠT** | Đã test tạo ZIP chuẩn SQLite Backup API → tạo thêm sản phẩm mới → phục hồi từ ZIP → dữ liệu trở về nguyên trạng, đồng thời tự tạo bản dự phòng `pre_restore` |
| 15 | Nâng cấp ứng dụng giữ nguyên dữ liệu | **ĐẠT (Cấu trúc)** | Dữ liệu lưu tại `%LOCALAPPDATA%\SmartPOS\`, `deleteAppDataOnUninstall: false`, tự tạo snapshot `pre-upgrade` trước migration |
| 16 | Cài đặt trên máy Windows sạch không có Node.js | **CHƯA KIỂM THỬ MÁY VẬT LÝ SẠCH** | Đã kiểm chứng `release/win-unpacked/SMART POS.exe` chạy bằng runtime Electron đóng gói kèm `better-sqlite3` (không dùng Node hệ thống), nhưng cần chạy thử trực tiếp `SmartPOS-Setup.exe` trên 1 máy Windows sạch không có công cụ lập trình trước khi triển khai đại trà |

---

## 3. Kết quả Benchmark thực tế quy mô lớn (`scripts/benchmark.ts` → `samples/benchmark-results.json`)

**Quy mô dữ liệu đo thực tế trong SQLite**:
- **50.000 sản phẩm** (+ 50.000 bản ghi tồn kho)
- **20.000 khách hàng**
- **100.000 hóa đơn**
- Tổng dung lượng file `smartpos.db`: **65,32 MB**

| Chỉ số đo thực tế | Mục tiêu | Kết quả đo thực tế | Đánh giá |
|---|---|---|---|
| Khởi động Desktop GUI (`SMART POS.exe` → DB & server sẵn sàng) | `< 5.000 ms` | **1.055 ms** | **ĐẠT (nhanh hơn 4,7×)** |
| Quét mã vạch chính xác (50.000 sản phẩm) | `< 200 ms` | **avg 2,16 ms** / p95 **3,22 ms** | **ĐẠT (nhanh hơn 90×)** |
| Tìm theo tiền tố SKU (50.000 sản phẩm) | `< 200 ms` | **avg 45,32 ms** / p95 **68,83 ms** | **ĐẠT** |
| Tìm tên tiếng Việt không dấu (50.000 sản phẩm) | `< 200 ms` | **avg 47,15 ms** / p95 **65,75 ms** | **ĐẠT** |
| Tìm khách hàng theo SĐT (20.000 khách hàng) | `< 200 ms` | **avg 22,99 ms** / p95 **38,75 ms** | **ĐẠT** |
| Thanh toán POS nguyên tử (trên DB 100.000 hóa đơn) | `< 100 ms` | **avg 13,59 ms** / p95 **53,72 ms** | **ĐẠT** |
| Tổng hợp Dashboard thời gian thực (100k HĐ + 50k SP) | `< 1.000 ms` | **avg 670,97 ms** / p95 **932,02 ms** | **ĐẠT** |

---

## 4. Danh sách phần cứng chưa kiểm thử thực tế & Hạn chế còn tồn tại

Theo yêu cầu minh bạch tại Mục 21 & 22:

1. **Thiết bị phần cứng vật lý chưa có sẵn trên máy build để kiểm thử trực tiếp**:
   - Máy in hóa đơn nhiệt vật lý **K80 / K58** (USB / LAN).
   - Máy in tem mã vạch chuyên dụng (Xprinter / Godex) và máy in A4 vật lý.
   - Máy quét mã vạch USB 2D vật lý (đã kiểm thử logic nhận chuỗi + phím Enter ở chế độ HID).
   - Ngăn kéo đựng tiền kết nối cổng RJ11 qua máy in nhiệt (đã nâng cấp gửi xung raw byte ESC/POS `0x1B 0x70 0x00 0x19 0xFA` trực tiếp qua Win32 `winspool.drv` `OpenPrinter`/`WritePrinter` trong `src/electron/main.ts`; cần nghiệm thu bấm thử thực tế với máy in nhiệt và két tiền RJ11 vật lý tại quầy).
   - Màn hình phụ khách hàng thứ 2 cắm vật lý (đã xây dựng hoàn chỉnh cửa sổ thứ hai tự dò `screen.getAllDisplays()` và chế độ xem thử trên 1 màn hình).
   - Đo thực tế **60 FPS** và thời gian khởi động trên cấu hình máy POS yếu vật lý (Intel Celeron, RAM 4GB) — benchmark ở mục 3 được đo trên máy phát triển Windows 11 hiện tại.
2. **Chữ ký số Windows (Code Signing Certificate)**:
   - `SmartPOS-Setup.exe` hiện chưa ký bằng chứng chỉ EV/OV thương mại (`signAndEditExecutable: false`), nên Windows SmartScreen có thể hiển thị thông báo "Unknown publisher" ở lần chạy đầu (nhấn *More info → Run anyway*). Để loại bỏ cảnh báo này khi phát hành thương mại, chỉ cần gắn chứng chỉ Code Signing trong `electron-builder.yml`.
3. **Hóa đơn điện tử (HĐĐT)**:
   - Hệ thống đã tách biệt hoàn toàn **Phiếu bán hàng nội bộ** và trạng thái/mã tra cứu **Hóa đơn điện tử**, sẵn sàng tích hợp API của nhà cung cấp HĐĐT cụ thể (VNPT / Viettel / MISA / Bkav) sau khi chủ doanh nghiệp và kế toán chốt đối tác theo đúng khuyến nghị ở nhánh 09 của sơ đồ `.mm`.
4. **Sao lưu tự động hằng ngày (Đã hoàn thiện ở v1.1)**:
   - Đã bổ sung `src/server/db/scheduler.ts` (`startDailyBackupScheduler`) chạy nền tự kiểm tra mỗi 30 phút và tự tạo bản sao lưu `auto_daily` bằng SQLite Online Backup API khi quá 24 giờ chưa có bản sao lưu hợp lệ (đã kiểm thử tự động trong `tests/services-unit.test.ts`).
