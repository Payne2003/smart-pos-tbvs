# THIẾT KẾ CƠ SỞ DỮ LIỆU SMART POS (`DATABASE.md`)

## 1. Công nghệ & Cấu hình SQLite hiệu năng cao

- **Engine**: SQLite 3 thông qua `better-sqlite3` (native binding đồng bộ, tốc độ cực nhanh, không cần dịch vụ database bên ngoài).
- **Vị trí lưu trữ**:
  - Kinh doanh thật: `%LOCALAPPDATA%\SmartPOS\database\smartpos.db`
  - Chế độ dữ liệu mẫu riêng biệt: `%LOCALAPPDATA%\SmartPOS\demo\database\smartpos.db`
- **PRAGMA áp dụng khi khởi tạo kết nối**:
  - `PRAGMA journal_mode = WAL;` — Cho phép đọc ghi đồng thời, an toàn khi mất điện đột ngột.
  - `PRAGMA foreign_keys = ON;` — Ràng buộc toàn vẹn khóa ngoại tuyệt đối.
  - `PRAGMA synchronous = NORMAL;` — Cân bằng độ bền WAL và hiệu năng SSD trên máy POS phổ thông.
  - `PRAGMA busy_timeout = 5000;` — Tránh lỗi `SQLITE_BUSY`.
  - `PRAGMA cache_size = -32000;` — Giới hạn cache RAM ~32 MB, tối ưu cho máy POS RAM 4–8 GB.
- **Đơn vị tiền tệ**: Tất cả cột tiền VND lưu kiểu `INTEGER` (số nguyên đồng Việt Nam), tránh hoàn toàn sai số dấu phẩy động.

## 2. Danh sách 35 bảng nghiệp vụ (`src/server/db/migrations/001_initial_schema.ts`)

| Nhóm | Bảng | Vai trò chính |
|---|---|---|
| Hệ thống & Bảo mật | `schema_migrations`, `settings`, `roles`, `role_permissions`, `users`, `user_sessions`, `audit_logs`, `backup_logs` | Quản trị phiên bản DB, cấu hình, 8 vai trò + 50 quyền chi tiết, phiên đăng nhập, nhật ký trước/sau, lịch sử sao lưu |
| Danh mục hàng hóa | `categories`, `brands`, `suppliers`, `products`, `product_combo_items`, `product_accessories`, `product_serials` | 12 danh mục TBVS, biến thể màu/kích thước, thông số kỹ thuật JSON, bộ ghép/nguyên hộp, phụ kiện tương thích, số Serial |
| Quản lý giá | `price_lists`, `price_list_items`, `price_change_history`, `customer_price_overrides` | 9 bảng giá chuẩn, giá riêng khách hàng, lịch hiệu lực, lịch sử phiên bản & khôi phục giá cũ |
| Kho đa phân khu | `warehouses`, `warehouse_locations`, `inventory_balances`, `inventory_movements`, `stock_transfers`, `stock_transfer_items`, `stock_counts`, `stock_count_items`, `stock_writeoffs`, `stock_writeoff_items` | 5 phân khu tồn (`sellable`, `display`, `defective`, `inspection`, `warranty`) + `reserved` + `incoming` + `in_transit`; thẻ kho bắt buộc mọi biến động; chuyển kho 2 bước; kiểm kho; hủy nứt vỡ sứ |
| Mua hàng NCC | `purchase_orders`, `purchase_order_items`, `goods_receipts`, `goods_receipt_items` | Đặt mua, ứng trước, nhận nhiều đợt, tách hàng đạt & cách ly lỗi, phân bổ cước nhập, bình quân di động giá vốn |
| Khách hàng & Công trình | `customers`, `projects`, `quotations`, `quotation_items` | Hồ sơ khách, hạn mức nợ, nhiều công trình/khách, báo giá theo phòng có phiên bản |
| Bán hàng & POS | `shifts`, `sales_orders`, `sales_order_items`, `pos_draft_carts` | Mở/đóng ca, hóa đơn POS & đơn đặt hàng tách biệt nội bộ vs HĐĐT, giỏ hàng lưu tạm SQLite chống mất điện |
| Hậu mãi | `deliveries`, `delivery_items`, `installations`, `returns`, `return_items`, `warranties`, `warranty_logs` | Giao nhiều đợt & COD, lắp đặt & nghiệm thu vật tư phát sinh, đổi trả theo giới hạn đã giao, bảo hành theo SĐT/Serial |
| Tài chính | `payments`, `payment_allocations`, `cashbook_entries`, `debt_ledger` | Thanh toán kết hợp chống trùng `idempotency_key`, phân bổ công nợ, sổ quỹ tiền mặt/ngân hàng/thẻ, sổ đối chiếu tách cọc & nợ |

## 3. Chiến lược Index tối ưu cho 50.000 SP / 100.000 HĐ / 20.000 KH

- `idx_products_sku`, `idx_products_barcode`, `idx_products_mfg`, `idx_products_name_unsigned`, `idx_products_cat_brand`, `idx_products_active_updated`
- `idx_inv_bal_product_wh`, `idx_inv_mov_product_date`, `idx_inv_mov_voucher`
- `idx_customers_phone`, `idx_customers_name_unsigned`
- `idx_sales_orders_created`, `idx_sales_orders_customer`, `idx_sales_orders_project`, `idx_sales_orders_status`, `idx_sales_order_items_order`, `idx_sales_order_items_product`
- `idx_payments_created`, `idx_cashbook_created`, `idx_debt_ledger_entity`, `idx_warranties_phone`, `idx_warranties_serial`, `idx_audit_logs_created`

## 4. Cơ chế sao lưu & khôi phục an toàn WAL (`src/server/db/backup.ts`)

1. Dùng `await db.backup(tmpDbPath)` (SQLite Online Backup API) tạo snapshot nhất quán tuyệt đối trong khi WAL đang hoạt động — **không bao giờ** copy thô file DB đang mở.
2. Chạy `PRAGMA integrity_check` trực tiếp trên file snapshot.
3. Nén thành file `.zip` chứa: `database/smartpos.db` + toàn bộ thư mục `products/` (ảnh) + `settings/` (logo) + `manifest.json`.
4. Khi khôi phục: xác thực file `.zip` và `integrity_check` trước → tự động tạo bản sao lưu hiện trạng (`pre_restore`) → đóng kết nối DB & checkpoint WAL → ghi đè an toàn và nạp lại kết nối.
