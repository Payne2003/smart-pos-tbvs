import QRCode from 'qrcode';
import JsBarcode from 'jsbarcode';
import type { StoreSettings } from '@shared/types';
import { formatDateTimeVN, formatDateVN, formatVND } from '@shared/utils/vietnamese';
import { resolveMediaUrl } from './api';

export async function generateQrDataUrl(text: string, width = 220): Promise<string> {
  if (!text) return '';
  return QRCode.toDataURL(text, { width, margin: 1, errorCorrectionLevel: 'M' });
}

export function generateBarcodeSvg(code: string): string {
  try {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    JsBarcode(svg, code || '000000000000', {
      format: 'CODE128',
      width: 1.6,
      height: 44,
      displayValue: true,
      fontSize: 12,
      margin: 4,
    });
    return svg.outerHTML;
  } catch {
    return `<div style="font-family:monospace;font-weight:700;font-size:13px">${code}</div>`;
  }
}

export function buildReceiptHtml(params: {
  settings: StoreSettings;
  order: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
  isReprint?: boolean;
  width?: '80mm' | '58mm';
  qrDataUrl?: string;
}): string {
  const { settings, order, items, isReprint, width = '80mm', qrDataUrl } = params;
  const maxPx = width === '58mm' ? '210px' : '290px';
  const logoSrc = resolveMediaUrl(settings.logo_path);
  const isDepositOnly = order.doc_type === 'sales_order' && Number(order.deposit_received) > 0 && Number(order.delivered_goods_total) === 0;
  const docTitle = isDepositOnly ? 'PHIẾU XÁC NHẬN ĐƠN & ĐẶT CỌC' : 'PHIẾU BÁN HÀNG NỘI BỘ';

  const rowsHtml = items
    .map(
      (i) => `
      <tr>
        <td colspan="3" style="padding-top:5px;font-weight:600">${i.product_name}</td>
      </tr>
      <tr style="border-bottom:1px dashed #cbd5e1">
        <td style="padding-bottom:5px;color:#475569">${i.product_sku}</td>
        <td style="padding-bottom:5px;text-align:center">${i.qty_ordered} x ${formatVND(Number(i.unit_price), false)}</td>
        <td style="padding-bottom:5px;text-align:right;font-weight:600">${formatVND(Number(i.line_total), false)}</td>
      </tr>`
    )
    .join('');

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    body{font-family:'Segoe UI',Arial,sans-serif;font-size:${width === '58mm' ? '11px' : '12px'};color:#0f172a;margin:0;padding:8px;width:${maxPx}}
    .center{text-align:center}
    .right{text-align:right}
    .bold{font-weight:700}
    .reprint{border:1.5px solid #dc2626;color:#dc2626;font-weight:700;text-align:center;padding:3px;margin:6px 0;font-size:11px;letter-spacing:1px}
    .divider{border-top:1px dashed #64748b;margin:8px 0}
    table{width:100%;border-collapse:collapse}
    .row{display:flex;justify-content:space-between;margin:3px 0}
    .notice{font-size:10px;color:#475569;text-align:center;margin-top:8px;font-style:italic}
  </style></head><body>
    <div class="center">
      ${logoSrc ? `<img src="${logoSrc}" style="max-height:44px;margin-bottom:4px" />` : ''}
      <div class="bold" style="font-size:14px">${settings.store_name}</div>
      ${settings.store_address ? `<div style="font-size:11px">${settings.store_address}</div>` : ''}
      ${settings.store_phone ? `<div style="font-size:11px">ĐT: ${settings.store_phone}</div>` : ''}
    </div>
    <div class="divider"></div>
    <div class="center bold" style="font-size:13px">${docTitle}</div>
    ${isReprint ? '<div class="reprint">*** BẢN IN LẠI — KHÔNG TẠO GIAO DỊCH MỚI ***</div>' : ''}
    <div style="margin-top:6px">
      <div class="row"><span>Mã phiếu:</span><span class="bold">${order.code}</span></div>
      <div class="row"><span>Ngày giờ:</span><span>${formatDateTimeVN(String(order.created_at || new Date().toISOString()))}</span></div>
      <div class="row"><span>Khách hàng:</span><span>${order.customer_name || 'Khách lẻ'}</span></div>
      ${order.customer_phone ? `<div class="row"><span>SĐT:</span><span>${order.customer_phone}</span></div>` : ''}
      ${order.project_name ? `<div class="row"><span>Công trình:</span><span>${order.project_name}</span></div>` : ''}
      <div class="row"><span>Nhân viên:</span><span>${order.seller_name || '—'}</span></div>
    </div>
    <div class="divider"></div>
    <table><tbody>${rowsHtml}</tbody></table>
    <div style="margin-top:8px">
      <div class="row"><span>Tổng tiền hàng:</span><span>${formatVND(Number(order.subtotal))}</span></div>
      ${Number(order.item_discount_total) + Number(order.order_discount_amount) > 0 ? `<div class="row"><span>Chiết khấu:</span><span>-${formatVND(Number(order.item_discount_total) + Number(order.order_discount_amount))}</span></div>` : ''}
      ${Number(order.shipping_fee) > 0 ? `<div class="row"><span>Phí vận chuyển:</span><span>${formatVND(Number(order.shipping_fee))}</span></div>` : ''}
      ${Number(order.install_fee) > 0 ? `<div class="row"><span>Công lắp đặt:</span><span>${formatVND(Number(order.install_fee))}</span></div>` : ''}
      ${Number(order.tax_amount) > 0 ? `<div class="row"><span>Thuế VAT (${order.tax_rate}%):</span><span>${formatVND(Number(order.tax_amount))}</span></div>` : ''}
      <div class="divider"></div>
      <div class="row bold" style="font-size:14px"><span>TỔNG CỘNG:</span><span>${formatVND(Number(order.grand_total))}</span></div>
      ${Number(order.deposit_received) > 0 ? `<div class="row"><span>Tiền đặt cọc đã nhận:</span><span class="bold">${formatVND(Number(order.deposit_received))}</span></div>` : ''}
      <div class="row"><span>Khách đã thanh toán:</span><span class="bold">${formatVND(Number(order.paid_total))}</span></div>
      ${Number(order.debt_amount) > 0 ? `<div class="row bold" style="color:#dc2626"><span>Công nợ còn lại:</span><span>${formatVND(Number(order.debt_amount))}</span></div>` : ''}
      ${isDepositOnly ? `<div class="row"><span>Còn lại theo hợp đồng (chưa giao):</span><span>${formatVND(Math.max(0, Number(order.grand_total) - Number(order.deposit_received)))}</span></div>` : ''}
    </div>
    ${qrDataUrl ? `<div class="center" style="margin-top:10px"><img src="${qrDataUrl}" style="width:140px;height:140px"/><div style="font-size:10px">Quét mã VietQR chuyển khoản</div></div>` : ''}
    <div class="divider"></div>
    <div class="center" style="font-size:11px">${settings.receipt_footer}</div>
    <div class="notice">Lưu ý: Đây là phiếu bán hàng nội bộ, không thay thế hóa đơn điện tử GTGT theo quy định pháp luật.</div>
  </body></html>`;
}

export function buildQuotationA4Html(params: {
  settings: StoreSettings;
  quotation: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
}): string {
  const { settings, quotation, items } = params;
  const logoSrc = resolveMediaUrl(settings.logo_path);

  // Group items by room_name (Mindmap 07: "Báo giá A4/PDF chia theo phòng, hiện ảnh, mã, SL, đơn giá")
  const byRoom = new Map<string, Array<Record<string, unknown>>>();
  for (const item of items) {
    const room = String(item.room_name || 'Khu vực chung');
    const arr = byRoom.get(room) ?? [];
    arr.push(item);
    byRoom.set(room, arr);
  }

  let sectionsHtml = '';
  let idx = 1;
  for (const [room, roomItems] of byRoom.entries()) {
    const roomSum = roomItems.reduce((s, i) => s + Number(i.line_total), 0);
    sectionsHtml += `
      <tr style="background:#EEF5FF">
        <td colspan="7" style="padding:8px 10px;font-weight:700;color:#0849B5">${room} — Tạm tính: ${formatVND(roomSum)}</td>
      </tr>`;
    for (const item of roomItems) {
      const img = resolveMediaUrl(String(item.image_path || ''));
      sectionsHtml += `
        <tr>
          <td style="text-align:center">${idx++}</td>
          <td style="text-align:center">${img ? `<img src="${img}" style="width:44px;height:44px;object-fit:cover;border-radius:6px"/>` : '—'}</td>
          <td>
            <div style="font-weight:600">${item.product_name}</div>
            <div style="font-size:11px;color:#64748B">SKU: ${item.product_sku}${item.dimensions ? ` • KT: ${item.dimensions}` : ''}${item.color ? ` • Màu: ${item.color}` : ''}</div>
            ${item.specs_warning ? `<div style="font-size:11px;color:#B45309;margin-top:2px">Lưu ý kỹ thuật: ${item.specs_warning}</div>` : ''}
          </td>
          <td style="text-align:center">${item.unit}</td>
          <td style="text-align:center;font-weight:600">${item.quantity}</td>
          <td style="text-align:right">${formatVND(Number(item.unit_price), false)}</td>
          <td style="text-align:right;font-weight:700">${formatVND(Number(item.line_total), false)}</td>
        </tr>`;
    }
  }

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    body{font-family:'Segoe UI',Arial,sans-serif;color:#172033;margin:0;padding:28px;font-size:13px;line-height:1.45}
    .header{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0866E8;padding-bottom:16px;margin-bottom:18px}
    h1{margin:0;color:#0866E8;font-size:22px;letter-spacing:.3px}
    table{width:100%;border-collapse:collapse;margin-top:12px}
    th,td{border:1px solid #CBD5E1;padding:7px 8px;vertical-align:middle}
    th{background:#0866E8;color:#fff;font-size:12px;text-transform:uppercase}
    .totals{width:340px;margin-left:auto;margin-top:16px}
    .totals td{border:none;padding:4px 8px}
    .terms{margin-top:20px;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 16px;font-size:12px}
    .sigs{display:flex;justify-content:space-between;margin-top:34px;text-align:center}
    .sigs div{width:220px}
  </style></head><body>
    <div class="header">
      <div style="display:flex;gap:14px;align-items:center">
        ${logoSrc ? `<img src="${logoSrc}" style="max-height:64px;border-radius:8px"/>` : ''}
        <div>
          <div style="font-size:17px;font-weight:700;color:#0849B5">${settings.store_name}</div>
          <div style="font-size:12px;color:#475569">${settings.store_address || ''}</div>
          <div style="font-size:12px;color:#475569">Điện thoại: ${settings.store_phone || '—'} ${settings.store_tax_code ? `• MST: ${settings.store_tax_code}` : ''}</div>
        </div>
      </div>
      <div style="text-align:right">
        <h1>BẢNG BÁO GIÁ</h1>
        <div style="font-weight:600">Số: ${quotation.code} (Phiên bản v${quotation.version || 1})</div>
        <div>Ngày lập: ${formatDateVN(String(quotation.created_at || new Date().toISOString()))}</div>
        <div>Hiệu lực đến: ${formatDateVN(String(quotation.valid_until || ''))}</div>
      </div>
    </div>

    <div style="display:flex;justify-content:space-between;margin-bottom:14px;background:#F4F7FB;padding:12px 16px;border-radius:8px">
      <div>
        <div><strong>Kính gửi:</strong> ${quotation.customer_name || 'Quý khách hàng'}</div>
        <div><strong>Điện thoại:</strong> ${quotation.customer_phone || '—'}</div>
        <div><strong>Địa chỉ:</strong> ${quotation.customer_address || '—'}</div>
      </div>
      <div style="text-align:right">
        <div><strong>Công trình:</strong> ${quotation.project_name || 'Mua lẻ showroom'}</div>
        <div><strong>Nhân viên tư vấn:</strong> ${quotation.created_by_name || '—'}</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th style="width:38px">STT</th>
          <th style="width:58px">Ảnh</th>
          <th>Tên sản phẩm & Thông số</th>
          <th style="width:54px">ĐVT</th>
          <th style="width:48px">SL</th>
          <th style="width:110px">Đơn giá (₫)</th>
          <th style="width:120px">Thành tiền (₫)</th>
        </tr>
      </thead>
      <tbody>${sectionsHtml}</tbody>
    </table>

    <table class="totals">
      <tr><td>Tổng tiền thiết bị:</td><td style="text-align:right;font-weight:600">${formatVND(Number(quotation.subtotal))}</td></tr>
      ${Number(quotation.discount_amount) > 0 ? `<tr><td>Chiết khấu toàn đơn:</td><td style="text-align:right;color:#16A34A">-${formatVND(Number(quotation.discount_amount))}</td></tr>` : ''}
      ${Number(quotation.tax_amount) > 0 ? `<tr><td>Thuế VAT (${quotation.tax_rate}%):</td><td style="text-align:right">${formatVND(Number(quotation.tax_amount))}</td></tr>` : ''}
      ${Number(quotation.shipping_fee) > 0 ? `<tr><td>Phí vận chuyển:</td><td style="text-align:right">${formatVND(Number(quotation.shipping_fee))}</td></tr>` : ''}
      ${Number(quotation.install_fee) > 0 ? `<tr><td>Chi phí lắp đặt:</td><td style="text-align:right">${formatVND(Number(quotation.install_fee))}</td></tr>` : ''}
      <tr style="border-top:2px solid #0866E8;font-size:16px;color:#0866E8;font-weight:700">
        <td>TỔNG CỘNG BÁO GIÁ:</td><td style="text-align:right">${formatVND(Number(quotation.total_amount))}</td>
      </tr>
    </table>

    <div class="terms">
      <div><strong>Điều kiện đặt cọc & thanh toán:</strong> ${quotation.deposit_terms || 'Đặt cọc 30% khi xác nhận đơn hàng'}</div>
      <div style="margin-top:4px"><strong>Phạm vi lắp đặt:</strong> ${quotation.install_scope || 'Lắp đặt hoàn thiện theo điểm chờ tiêu chuẩn'}</div>
      ${settings.bank_account_number ? `<div style="margin-top:4px"><strong>Tài khoản chuyển khoản:</strong> ${settings.bank_name} — STK: ${settings.bank_account_number} — Chủ TK: ${settings.bank_account_name}</div>` : ''}
      <div style="margin-top:4px;color:#64748B"><em>* Báo giá không bao gồm giá vốn nội bộ. Báo giá này chưa giữ hàng trong kho cho đến khi xác nhận đơn và đặt cọc.</em></div>
    </div>

    <div class="sigs">
      <div><strong>ĐẠI DIỆN KHÁCH HÀNG</strong><br/><span style="font-size:11px;color:#64748B">(Ký xác nhận duyệt báo giá)</span></div>
      <div><strong>ĐẠI DIỆN SHOWROOM</strong><br/><span style="font-size:11px;color:#64748B">(Ký, ghi rõ họ tên)</span></div>
    </div>
  </body></html>`;
}

export function buildDeliverySheetHtml(params: {
  settings: StoreSettings;
  delivery: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
}): string {
  const { settings, delivery, items } = params;
  const rows = items
    .map(
      (i, idx) => `
      <tr>
        <td style="text-align:center">${idx + 1}</td>
        <td><strong>${i.location_code || '—'}</strong></td>
        <td>${i.sku}</td>
        <td>${i.product_name}</td>
        <td style="text-align:center">${i.qty_delivered || i.qty_planned} ${i.unit || ''}</td>
        <td style="text-align:center">${i.package_count || 1} kiện</td>
      </tr>`
    )
    .join('');

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    body{font-family:'Segoe UI',Arial,sans-serif;padding:24px;color:#172033;font-size:13px}
    table{width:100%;border-collapse:collapse;margin-top:14px}
    th,td{border:1px solid #CBD5E1;padding:7px 8px}
    th{background:#F1F5F9;text-align:left}
  </style></head><body>
    <h2 style="margin:0;color:#0866E8">PHIẾU SOẠN HÀNG & BÀN GIAO VẬN CHUYỂN</h2>
    <div>${settings.store_name} — ${settings.store_phone}</div>
    <hr/>
    <p><strong>Mã phiếu giao:</strong> ${delivery.code} | <strong>Đơn hàng:</strong> ${delivery.order_code || '—'} | <strong>Ngày giao:</strong> ${formatDateVN(String(delivery.scheduled_date || delivery.created_at))}</p>
    <p><strong>Người nhận:</strong> ${delivery.receiver_name || delivery.customer_name || '—'} (${delivery.receiver_phone || delivery.customer_phone || '—'}) | <strong>Địa chỉ:</strong> ${delivery.address || '—'}</p>
    <p><strong>Tổng số kiện:</strong> ${delivery.package_count || 1} kiện | <strong>Thu hộ COD dự kiến:</strong> ${formatVND(Number(delivery.cod_expected || 0))}</p>
    <table>
      <thead><tr><th>STT</th><th>Vị trí kệ</th><th>SKU</th><th>Sản phẩm</th><th>Số lượng</th><th>Số kiện</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <div style="display:flex;justify-content:space-between;margin-top:36px;text-align:center">
      <div><strong>Thủ kho xuất hàng</strong><br/><small>(Ký, xác nhận đủ kiện)</small></div>
      <div><strong>Nhân viên giao hàng</strong><br/><small>(Ký nhận hàng nguyên vẹn)</small></div>
      <div><strong>Người nhận tại công trình</strong><br/><small>(Ký, xác nhận đủ số lượng)</small></div>
    </div>
  </body></html>`;
}

export function buildDebtStatementHtml(params: {
  settings: StoreSettings;
  customer: Record<string, unknown>;
  summary: { openingDebt: number; totalCharges: number; totalPaid: number; closingDebt: number };
  entries: Array<Record<string, unknown>>;
}): string {
  const { settings, customer, summary, entries } = params;
  const rows = entries
    .map(
      (e) => `
      <tr>
        <td>${formatDateVN(String(e.created_at))}</td>
        <td>${e.order_code || e.payment_code || '—'}</td>
        <td>${e.note || e.entry_type}</td>
        <td style="text-align:right">${Number(e.debt_delta) > 0 ? formatVND(Number(e.debt_delta), false) : '—'}</td>
        <td style="text-align:right">${Number(e.debt_delta) < 0 ? formatVND(Math.abs(Number(e.debt_delta)), false) : '—'}</td>
        <td style="text-align:right;font-weight:700">${formatVND(Number(e.debt_balance_after), false)}</td>
      </tr>`
    )
    .join('');

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    body{font-family:'Segoe UI',Arial,sans-serif;padding:24px;color:#172033;font-size:13px}
    table{width:100%;border-collapse:collapse;margin-top:14px}
    th,td{border:1px solid #CBD5E1;padding:6px 8px}
    th{background:#0866E8;color:#fff}
  </style></head><body>
    <h2 style="margin:0;color:#0866E8">BIÊN BẢN ĐỐI CHIẾU CÔNG NỢ KHÁCH HÀNG</h2>
    <div>${settings.store_name} — ${settings.store_address} — ĐT: ${settings.store_phone}</div>
    <hr/>
    <p><strong>Khách hàng:</strong> ${customer.name} (${customer.code}) | <strong>SĐT:</strong> ${customer.phone}</p>
    <p><strong>Nợ đầu kỳ:</strong> ${formatVND(summary.openingDebt)} | <strong>Phát sinh nợ:</strong> ${formatVND(summary.totalCharges)} | <strong>Đã thanh toán:</strong> ${formatVND(summary.totalPaid)} | <strong>Dư nợ cuối kỳ:</strong> <span style="color:#dc2626;font-weight:700">${formatVND(summary.closingDebt)}</span></p>
    <p><strong>Tiền cọc chưa cấn trừ (theo dõi riêng):</strong> ${formatVND(Number(customer.deposit_balance || 0))}</p>
    <table>
      <thead><tr><th>Ngày</th><th>Chứng từ</th><th>Diễn giải</th><th>Phát sinh tăng (₫)</th><th>Đã trả / Giảm (₫)</th><th>Dư nợ sau GD (₫)</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
  </body></html>`;
}

export function buildBarcodeLabelHtml(items: Array<{ sku: string; barcode?: string; name: string; price: number; location?: string }>): string {
  const cards = items
    .map(
      (i) => `
      <div style="border:1px solid #cbd5e1;border-radius:6px;padding:8px;width:210px;text-align:center;page-break-inside:avoid">
        <div style="font-size:11px;font-weight:700;height:28px;overflow:hidden">${i.name}</div>
        <div style="margin:4px 0">${generateBarcodeSvg(i.barcode || i.sku)}</div>
        <div style="display:flex;justify-content:space-between;font-size:11px;font-weight:700">
          <span>${i.location || i.sku}</span>
          <span style="color:#0866E8">${formatVND(i.price)}</span>
        </div>
      </div>`
    )
    .join('');

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    body{font-family:'Segoe UI',Arial,sans-serif;margin:0;padding:10px;display:flex;flex-wrap:wrap;gap:10px}
  </style></head><body>${cards}</body></html>`;
}

export function buildWarrantyTicketHtml(settings: StoreSettings, w: Record<string, unknown>): string {
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    body{font-family:'Segoe UI',Arial,sans-serif;padding:24px;color:#172033;font-size:13px}
    .box{border:1px solid #cbd5e1;border-radius:8px;padding:14px;margin-top:12px}
  </style></head><body>
    <h2 style="margin:0;color:#0866E8">PHIẾU TIẾP NHẬN BẢO HÀNH</h2>
    <div>${settings.store_name} — ${settings.store_phone}</div>
    <div class="box">
      <p><strong>Mã phiếu:</strong> ${w.code} | <strong>Ngày tiếp nhận:</strong> ${formatDateTimeVN(String(w.created_at))}</p>
      <p><strong>Khách hàng:</strong> ${w.customer_name} — ĐT: ${w.customer_phone}</p>
      <p><strong>Sản phẩm:</strong> ${w.product_name} ${w.serial_number ? `| Serial: ${w.serial_number}` : ''}</p>
      <p><strong>Hạn bảo hành hãng:</strong> ${formatDateVN(String(w.brand_warranty_until || ''))}</p>
      <p><strong>Mô tả lỗi:</strong> ${w.issue_description}</p>
      <p><strong>Ngày hẹn trả dự kiến:</strong> ${formatDateVN(String(w.promised_return_date || ''))}</p>
    </div>
  </body></html>`;
}

export function buildLocationLabelHtml(
  locations: Array<{ location_code: string; warehouse_name?: string; zone: string; aisle: string; rack: string; bin: string; description?: string }>
): string {
  const cards = locations
    .map(
      (loc) => `
      <div style="border:2px solid #0866E8;border-radius:8px;padding:10px;width:240px;text-align:center;page-break-inside:avoid">
        <div style="font-size:11px;font-weight:700;color:#0849B5;text-transform:uppercase">${loc.warehouse_name || 'VỊ TRÍ KHO'}</div>
        <div style="font-size:20px;font-weight:800;letter-spacing:1px;margin:4px 0">${loc.location_code}</div>
        <div style="margin:4px 0">${generateBarcodeSvg(loc.location_code)}</div>
        <div style="font-size:11px;color:#475569">Khu ${loc.zone} • Dãy ${loc.aisle} • Kệ ${loc.rack} • Ô ${loc.bin}</div>
        ${loc.description ? `<div style="font-size:10px;color:#64748B;margin-top:2px">${loc.description}</div>` : ''}
      </div>`
    )
    .join('');

  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><style>
    body{font-family:'Segoe UI',Arial,sans-serif;margin:0;padding:10px;display:flex;flex-wrap:wrap;gap:12px}
  </style></head><body>${cards}</body></html>`;
}
