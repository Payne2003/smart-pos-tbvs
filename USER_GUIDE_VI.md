# HƯỚNG DẪN SỬ DỤNG SMART POS TIẾNG VIỆT (`USER_GUIDE_VI.md`)

## 1. Cài đặt và Thiết lập lần đầu (Setup Wizard 10 bước)

1. Tải file **`SmartPOS-Setup.exe`** về máy POS Windows 10/11 x64 và nhấp đúp để cài đặt (không cần cài Node.js, không cần cài Database, không cần Internet).
2. Khi mở ứng dụng lần đầu, **Trợ lý thiết lập 10 bước** sẽ tự động hướng dẫn:
   - Nhập tên showroom, số điện thoại, địa chỉ, mã số thuế.
   - Tải logo doanh nghiệp.
   - Tạo tài khoản **Chủ doanh nghiệp** và **mã PIN duyệt nhanh** (dùng để duyệt bán dưới giá sàn, vượt hạn mức nợ, hoàn tiền).
   - Xác nhận 5 kho mặc định (Showroom, Kho hàng bán, Trưng bày, Hàng lỗi, Bảo hành).
   - Chọn máy in nhiệt K80/K58, máy in A4 và máy in tem mã vạch.
   - Nhập số tài khoản ngân hàng để tự động tạo mã **VietQR động offline**.
   - Chọn thư mục sao lưu (khuyến nghị chọn ổ `D:\SmartPOS-Backups` hoặc USB).
   - Nhập danh mục sản phẩm từ file Excel mẫu (`samples/SmartPOS-Mau-Nhap-San-Pham.xlsx`) hoặc bắt đầu trống.
3. **Chế độ Trải nghiệm dữ liệu mẫu**: Bạn có thể nhấn **"Trải nghiệm dữ liệu mẫu riêng biệt"** ngay tại màn hình cài đặt hoặc màn hình đăng nhập. Dữ liệu mẫu nằm tách biệt tại `%LOCALAPPDATA%\SmartPOS\demo\`, hoàn toàn không ảnh hưởng dữ liệu thật.

## 2. Quy trình bán hàng hàng ngày tại Quầy POS

### Bước 1: Mở ca làm việc
- Đăng nhập bằng tài khoản nhân viên.
- Vào **02. Bán hàng POS** → chọn **Kho xuất** → nhấn **Chưa mở ca** → nhập số tiền mặt đầu ca trong ngăn kéo → **Xác nhận mở ca**.

### Bước 2: Tìm & quét sản phẩm nhanh
- Quét mã vạch bằng máy quét USB hoặc gõ tên không dấu (VD: `bon cau toto`), mã SKU, mã hãng.
- Sử dụng phím tắt nhanh:
  - `F2`: Con trỏ vào ô tìm/quét sản phẩm.
  - `F3`: Chọn khách hàng.
  - `F4`: Chọn bảng giá (Bán lẻ / Thợ / Nhà thầu / Đại lý / Công trình).
  - `F6`: Lưu tạm đơn hàng hiện tại (tự động lưu SQLite, mất điện mở lại không mất giỏ).
  - `F8`: Mở cửa sổ thanh toán.
  - `F9`: Thanh toán và in phiếu ngay.
  - `ESC`: Đóng cửa sổ đang mở.

### Bước 3: Thanh toán / Đặt cọc / Báo giá
- **Bán lẻ giao ngay**: Nhấn **Thanh toán (F8)** hoặc **Thanh toán & In (F9)** → nhập tiền mặt trên bàn phím số cảm ứng, hoặc nhấn **Tạo mã VietQR** để khách quét → kiểm tra biến động ngân hàng và tick **Xác nhận đã nhận chuyển khoản** → **Hoàn tất thanh toán**.
- **Đơn đặt hàng công trình (Báo giá → Nhận cọc → Giao nhiều đợt)**:
  1. Nhấn **Báo giá** (hoặc lập báo giá chi tiết theo từng phòng tại mục **13. Công trình → Báo giá**): in/xuất file PDF A4 chuyên nghiệp cho khách duyệt (chưa trừ tồn kho).
  2. Khi khách chốt đơn → chọn **Chốt đơn & Nhận cọc**: hệ thống tự giữ tồn kho (kể cả từng linh kiện trong bộ combo), tách riêng tiền cọc và chưa ghi nợ phần hàng chưa giao.
  3. Khi xuất hàng đợt 1, đợt 2 → vào **07. Đơn đặt hàng** → mở đơn → **Xuất giao đợt mới**: hệ thống tự trừ kho, nhả số giữ, tự động cấn trừ tiền cọc và chỉ ghi nợ phần chênh lệch chưa thanh toán.
  4. Khi thu nốt công nợ tại mục **11. Công nợ**: hệ thống chỉ giảm nợ & ghi sổ quỹ, tuyệt đối không trừ kho lần hai và không ghi trùng doanh thu.

### Bước 4: Đóng ca & Bàn giao
- Cuối ngày, tại màn hình POS nhấn nút **Ca đang mở** → đếm tiền mặt thực tế trong ngăn kéo → nhập giải trình nếu có chênh lệch → nhấn **Chốt ca & Tự động sao lưu**.

## 3. Hướng dẫn Sao lưu & Khôi phục dữ liệu

### Sao lưu dữ liệu an toàn
1. Vào **20. Cài đặt → Sao lưu & Khôi phục dữ liệu**.
2. Nhấn **Sao lưu ngay** hoặc chọn nút sao lưu nhanh sang **Ổ D (`D:\SmartPOS-Backups`)** / **USB ngoài**.
3. File sao lưu có dạng `SmartPOS_production_local_YYYYMMDD_HHMMSS.zip`, chứa trọn bộ:
   - Cơ sở dữ liệu `smartpos.db` (tạo bằng SQLite Online Backup API an toàn tuyệt đối với WAL).
   - Toàn bộ ảnh sản phẩm, ảnh nứt vỡ, logo cửa hàng và cấu hình.

### Khôi phục dữ liệu bằng giao diện
1. Vào **20. Cài đặt → Sao lưu & Khôi phục dữ liệu** → nhấn **Khôi phục từ file .zip**.
2. Chọn file `.zip` sao lưu cần phục hồi.
3. Phần mềm tự động kiểm tra tính toàn vẹn (`integrity_check`) của file sao lưu, tự động tạo một bản sao lưu dự phòng hiện trạng (`pre_restore`) trước khi ghi đè, sau đó tải lại toàn bộ dữ liệu.

## 4. Hướng dẫn chuyển SMART POS sang máy POS mới

1. Trên **máy POS cũ**: Vào **20. Cài đặt → Sao lưu & Khôi phục** → tạo bản sao lưu mới nhất và chép file `.zip` sang USB.
2. Trên **máy POS mới**:
   - Cài đặt `SmartPOS-Setup.exe`.
   - Mở SMART POS, hoàn tất nhanh Setup Wizard (tạo tài khoản quản trị tạm).
   - Vào **20. Cài đặt → Sao lưu & Khôi phục** → nhấn **Khôi phục từ file .zip** và chọn file `.zip` từ USB.
   - Sau khi khôi phục xong, toàn bộ sản phẩm, tồn kho, khách hàng, công nợ, hóa đơn, tài khoản nhân viên, ảnh sản phẩm và cấu hình cửa hàng từ máy cũ sẽ được phục hồi nguyên vẹn trên máy mới!
3. Khi **nâng cấp phiên bản mới** trên cùng máy POS: chỉ cần chạy file `SmartPOS-Setup.exe` mới đè lên — phần mềm tự giữ nguyên dữ liệu tại `%LOCALAPPDATA%\SmartPOS\` và tự tạo snapshot `pre-upgrade` trước khi cập nhật cấu trúc bảng.
