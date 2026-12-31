import type Database from 'better-sqlite3';
import { PERMISSIONS } from '@shared/constants/permissions';
import type { AuthUser } from '@shared/types';
import { calculateReturnSettlement, type RefundMethod } from '@shared/utils/returns';
import { toIntVND } from '@shared/utils/vietnamese';
import { generateCode, getAllSettings } from '../db/connection';
import type { AppContext } from '../context';
import {
  checkStockAvailability,
  expandProductForStock,
  mutateStock,
} from './inventory.service';
import { evaluateOrderFloorPrices } from './pricing.service';

export interface OrderItemInput {
  productId: number;
  roomName?: string;
  qty: number;
  unitPrice: number;
  discountAmount?: number;
  serialNumbers?: string[];
  note?: string;
}

export interface CreateSalesInput {
  docType: 'pos_invoice' | 'sales_order';
  customerId?: number | null;
  projectId?: number | null;
  quotationId?: number | null;
  warehouseId: number;
  priceListId?: number | null;
  shiftId?: number | null;
  items: OrderItemInput[];
  orderDiscountType?: 'amount' | 'percent';
  orderDiscountValue?: number;
  taxRate?: number;
  shippingFee?: number;
  installFee?: number;
  // Payment at creation
  paymentMethod?: 'cash' | 'bank_qr' | 'card' | 'mixed';
  cashAmount?: number;
  bankAmount?: number;
  cardAmount?: number;
  tenderedAmount?: number;
  bankConfirmed?: boolean;
  paymentReference?: string;
  dueDate?: string | null;
  notes?: string;
  idempotencyKey?: string;
  // Optional non-cash credit from a linked return/exchange (does not reduce unit price or gross profit)
  exchangeCreditAmount?: number;
  // Optional manager approval for floor price or debt limit override
  managerApproval?: {
    username: string;
    secret: string;
    reason: string;
  };
}

export function recordPaymentAndCashbook(
  db: Database.Database,
  params: {
    paymentType:
      | 'sale_payment'
      | 'deposit'
      | 'debt_collection'
      | 'refund'
      | 'supplier_payment'
      | 'supplier_advance'
      | 'other_income'
      | 'operating_expense'
      | 'safe_drop';
    direction: 'in' | 'out';
    method: 'cash' | 'bank_qr' | 'card' | 'mixed';
    cashAmount: number;
    bankAmount: number;
    cardAmount: number;
    tenderedAmount?: number;
    changeAmount?: number;
    customerId?: number | null;
    supplierId?: number | null;
    projectId?: number | null;
    orderId?: number | null;
    purchaseOrderId?: number | null;
    shiftId?: number | null;
    referenceCode?: string;
    idempotencyKey?: string;
    bankConfirmedBy?: number | null;
    category: string;
    note?: string;
    createdBy: number;
  }
): { paymentId: number; code: string; deduplicated: boolean } {
  if (params.idempotencyKey) {
    const existing = db
      .prepare('SELECT id, code FROM payments WHERE idempotency_key = ?')
      .get(params.idempotencyKey) as { id: number; code: string } | undefined;
    if (existing) {
      return { paymentId: existing.id, code: existing.code, deduplicated: true };
    }
  }

  const cashAmt = Math.max(0, toIntVND(params.cashAmount));
  const bankAmt = Math.max(0, toIntVND(params.bankAmount));
  const cardAmt = Math.max(0, toIntVND(params.cardAmount));
  const totalAmt = cashAmt + bankAmt + cardAmt;

  const prefix = params.direction === 'in' ? 'PT' : 'PC';
  const code = generateCode(db, prefix, 'payments');
  const bankConfirmedAt =
    bankAmt > 0 && params.bankConfirmedBy ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null;

  const res = db
    .prepare(
      `INSERT INTO payments (
        code, payment_type, direction, method, cash_amount, bank_amount, card_amount,
        amount, tendered_amount, change_amount, customer_id, supplier_id, project_id,
        order_id, purchase_order_id, shift_id, reference_code, idempotency_key,
        bank_confirmed_by, bank_confirmed_at, category, note, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      code,
      params.paymentType,
      params.direction,
      params.method,
      cashAmt,
      bankAmt,
      cardAmt,
      totalAmt,
      toIntVND(params.tenderedAmount ?? totalAmt),
      Math.max(0, toIntVND(params.changeAmount ?? 0)),
      params.customerId ?? null,
      params.supplierId ?? null,
      params.projectId ?? null,
      params.orderId ?? null,
      params.purchaseOrderId ?? null,
      params.shiftId ?? null,
      params.referenceCode ?? '',
      params.idempotencyKey ?? null,
      bankAmt > 0 ? params.bankConfirmedBy ?? null : null,
      bankConfirmedAt,
      params.category,
      params.note ?? '',
      params.createdBy
    );
  const paymentId = Number(res.lastInsertRowid);

  // Cashbook entries split cleanly by account (cash vs bank vs card)
  const addCashbook = (account: 'cash' | 'bank' | 'card', amt: number) => {
    if (amt <= 0) return;
    const cbCode = generateCode(db, 'SQ', 'cashbook_entries');
    db.prepare(
      `INSERT INTO cashbook_entries (code, account, direction, amount, category, payment_id, shift_id, reference_code, note, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      cbCode,
      account,
      params.direction,
      amt,
      params.category,
      paymentId,
      params.shiftId ?? null,
      params.referenceCode ?? code,
      params.note ?? '',
      params.createdBy
    );
  };

  addCashbook('cash', cashAmt);
  addCashbook('bank', bankAmt);
  addCashbook('card', cardAmt);

  // Update open shift counters if attached
  if (params.shiftId) {
    if (params.direction === 'in') {
      db.prepare(
        `UPDATE shifts
         SET cash_in_total = cash_in_total + ?,
             bank_total = bank_total + ?,
             card_total = card_total + ?,
             expected_cash = opening_cash + (cash_in_total + ?) - cash_out_total - cash_safe_drop
         WHERE id = ? AND status = 'open'`
      ).run(cashAmt, bankAmt, cardAmt, cashAmt, params.shiftId);
    } else if (params.paymentType === 'safe_drop') {
      db.prepare(
        `UPDATE shifts
         SET cash_safe_drop = cash_safe_drop + ?,
             expected_cash = opening_cash + cash_in_total - cash_out_total - (cash_safe_drop + ?)
         WHERE id = ? AND status = 'open'`
      ).run(cashAmt, cashAmt, params.shiftId);
    } else {
      db.prepare(
        `UPDATE shifts
         SET cash_out_total = cash_out_total + ?,
             expected_cash = opening_cash + cash_in_total - (cash_out_total + ?) - cash_safe_drop
         WHERE id = ? AND status = 'open'`
      ).run(cashAmt, cashAmt, params.shiftId);
    }
  }

  return { paymentId, code, deduplicated: false };
}

export function appendCustomerDebtLedger(
  db: Database.Database,
  params: {
    customerId: number;
    projectId?: number | null;
    orderId?: number | null;
    paymentId?: number | null;
    entryType: string;
    debtDelta: number;
    depositDelta: number;
    dueDate?: string | null;
    note?: string;
    createdBy: number;
  }
): { debtBalance: number; depositBalance: number } {
  const cust = db
    .prepare('SELECT debt_balance, deposit_balance FROM customers WHERE id = ?')
    .get(params.customerId) as { debt_balance: number; deposit_balance: number } | undefined;
  if (!cust) throw new Error(`Không tìm thấy khách hàng ID=${params.customerId}.`);

  const nextDebt = cust.debt_balance + toIntVND(params.debtDelta);
  const nextDeposit = Math.max(0, cust.deposit_balance + toIntVND(params.depositDelta));

  db.prepare(
    `UPDATE customers
     SET debt_balance = ?, deposit_balance = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(nextDebt, nextDeposit, params.customerId);

  db.prepare(
    `INSERT INTO debt_ledger (
      entity_type, entity_id, project_id, order_id, payment_id, entry_type,
      debt_delta, deposit_delta, debt_balance_after, deposit_balance_after,
      due_date, note, created_by
    ) VALUES ('customer', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.customerId,
    params.projectId ?? null,
    params.orderId ?? null,
    params.paymentId ?? null,
    params.entryType,
    toIntVND(params.debtDelta),
    toIntVND(params.depositDelta),
    nextDebt,
    nextDeposit,
    params.dueDate ?? null,
    params.note ?? '',
    params.createdBy
  );

  return { debtBalance: nextDebt, depositBalance: nextDeposit };
}

export function createOrderOrInvoice(
  ctx: AppContext,
  input: CreateSalesInput,
  user: AuthUser
): { order: Record<string, unknown>; deduplicated: boolean } {
  const db = ctx.db;

  // Idempotency guard (prevents double-click payment from creating duplicate invoices/deducting stock twice!)
  if (input.idempotencyKey) {
    const existing = db
      .prepare('SELECT * FROM sales_orders WHERE idempotency_key = ?')
      .get(input.idempotencyKey) as Record<string, unknown> | undefined;
    if (existing) {
      return { order: existing, deduplicated: true };
    }
  }

  if (!input.items || input.items.length === 0) {
    throw new Error('Giỏ hàng trống. Vui lòng thêm ít nhất một sản phẩm.');
  }

  const rawSubtotal = input.items.reduce(
    (sum, item) => sum + toIntVND(item.unitPrice) * item.qty,
    0
  );
  const itemDiscountTotal = input.items.reduce(
    (sum, item) => sum + Math.max(0, toIntVND(item.discountAmount ?? 0)),
    0
  );
  const afterItemDiscount = Math.max(0, rawSubtotal - itemDiscountTotal);

  const orderDiscountType = input.orderDiscountType ?? 'amount';
  const orderDiscountValue = Number(input.orderDiscountValue ?? 0);
  const orderDiscountAmount =
    orderDiscountType === 'percent'
      ? Math.round((afterItemDiscount * Math.min(100, Math.max(0, orderDiscountValue))) / 100)
      : Math.min(afterItemDiscount, Math.max(0, toIntVND(orderDiscountValue)));

  const goodsNetTotal = Math.max(0, afterItemDiscount - orderDiscountAmount);
  const taxRate = Math.max(0, Number(input.taxRate ?? 0));
  const taxAmount = Math.round((goodsNetTotal * taxRate) / 100);
  const shippingFee = Math.max(0, toIntVND(input.shippingFee ?? 0));
  const installFee = Math.max(0, toIntVND(input.installFee ?? 0));
  const grandTotal = goodsNetTotal + taxAmount + shippingFee + installFee;

  // 1. Evaluate floor price AFTER order-level discount allocation
  const pricingEval = evaluateOrderFloorPrices(db, input.items, orderDiscountAmount);
  let overrideApprovedBy: number | null = null;
  let overrideReason = '';

  if (pricingEval.violations.length > 0) {
    if (user.permissions.includes(PERMISSIONS.POS_OVERRIDE_FLOOR_PRICE)) {
      overrideApprovedBy = user.id;
      overrideReason = input.managerApproval?.reason || 'Chủ/Quản lý tự duyệt bán dưới giá sàn';
    } else if (input.managerApproval) {
      const check = ctx.verifyManagerApproval(
        input.managerApproval.username,
        input.managerApproval.secret,
        PERMISSIONS.POS_OVERRIDE_FLOOR_PRICE
      );
      if (!check.ok || !check.approver) {
        const err = new Error(check.error || 'Phê duyệt bán dưới giá sàn thất bại.') as Error & {
          statusCode?: number;
          code?: string;
          details?: unknown;
        };
        err.statusCode = 403;
        err.code = 'FLOOR_PRICE_APPROVAL_FAILED';
        err.details = pricingEval.violations;
        throw err;
      }
      overrideApprovedBy = check.approver.id;
      overrideReason = input.managerApproval.reason || 'Quản lý phê duyệt bán dưới giá sàn';
    } else {
      const err = new Error(
        `Có ${pricingEval.violations.length} sản phẩm giá sau giảm thấp hơn giá sàn. Yêu cầu quản lý phê duyệt.`
      ) as Error & { statusCode?: number; code?: string; details?: unknown };
      err.statusCode = 422;
      err.code = 'FLOOR_PRICE_VIOLATION';
      err.details = pricingEval.violations;
      throw err;
    }
  }

  // 2. Payment validation (no simulated bank confirmation!)
  const cashAmt = Math.max(0, toIntVND(input.cashAmount ?? 0));
  const bankAmt = Math.max(0, toIntVND(input.bankAmount ?? 0));
  const cardAmt = Math.max(0, toIntVND(input.cardAmount ?? 0));
  const paidNow = cashAmt + bankAmt + cardAmt;

  if (bankAmt > 0 && !input.bankConfirmed) {
    const err = new Error(
      'Vui lòng xác nhận thủ công đã nhận tiền chuyển khoản ngân hàng trước khi hoàn tất.'
    ) as Error & { statusCode?: number; code?: string };
    err.statusCode = 422;
    err.code = 'BANK_CONFIRMATION_REQUIRED';
    throw err;
  }

  // 3. Debt limit check for immediate POS invoice with unpaid balance
  const exchangeCreditApplied =
    input.docType === 'pos_invoice'
      ? Math.min(grandTotal, Math.max(0, toIntVND(input.exchangeCreditAmount ?? 0)))
      : 0;
  const netPayableAfterCredit = Math.max(0, grandTotal - exchangeCreditApplied);
  const posUnpaidDebt = input.docType === 'pos_invoice' ? Math.max(0, netPayableAfterCredit - paidNow) : 0;
  if (posUnpaidDebt > 0) {
    if (!input.customerId) {
      const err = new Error('Không thể ghi nợ cho Khách lẻ. Vui lòng chọn hoặc tạo hồ sơ khách hàng.') as Error & {
        statusCode?: number;
      };
      err.statusCode = 422;
      throw err;
    }
    const cust = db
      .prepare('SELECT debt_balance, debt_limit, name FROM customers WHERE id = ?')
      .get(input.customerId) as { debt_balance: number; debt_limit: number; name: string } | undefined;
    if (cust && cust.debt_limit > 0 && cust.debt_balance + posUnpaidDebt > cust.debt_limit) {
      if (user.permissions.includes(PERMISSIONS.DEBT_APPROVE_LIMIT)) {
        overrideApprovedBy = overrideApprovedBy ?? user.id;
        overrideReason = overrideReason || 'Duyệt bán vượt hạn mức công nợ';
      } else if (input.managerApproval) {
        const check = ctx.verifyManagerApproval(
          input.managerApproval.username,
          input.managerApproval.secret,
          PERMISSIONS.DEBT_APPROVE_LIMIT
        );
        if (!check.ok || !check.approver) {
          const err = new Error(check.error || 'Quản lý chưa duyệt vượt hạn mức nợ.') as Error & {
            statusCode?: number;
            code?: string;
          };
          err.statusCode = 403;
          err.code = 'DEBT_LIMIT_APPROVAL_FAILED';
          throw err;
        }
        overrideApprovedBy = check.approver.id;
        overrideReason = input.managerApproval.reason || 'Quản lý duyệt vượt hạn mức công nợ';
      } else {
        const err = new Error(
          `Khách hàng "${cust.name}" sẽ vượt hạn mức công nợ (${cust.debt_balance + posUnpaidDebt}đ > ${cust.debt_limit}đ). Cần quản lý phê duyệt.`
        ) as Error & { statusCode?: number; code?: string };
        err.statusCode = 422;
        err.code = 'DEBT_LIMIT_EXCEEDED';
        throw err;
      }
    }
  }

  // 4. Stock availability check (handles combos accurately!)
  const settings = getAllSettings(db);
  const shortages = checkStockAvailability(
    db,
    input.warehouseId,
    input.items.map((i) => ({ productId: i.productId, qty: i.qty }))
  );
  if (shortages.length > 0 && !settings.allow_negative_stock) {
    const first = shortages[0];
    const comboInfo = first.parentComboName ? ` (linh kiện của "${first.parentComboName}")` : '';
    const err = new Error(
      `Không đủ tồn kho khả dụng cho "${first.name}"${comboInfo}: cần ${first.required}, khả dụng ${first.available}.`
    ) as Error & { statusCode?: number; code?: string; details?: unknown };
    err.statusCode = 422;
    err.code = 'INSUFFICIENT_STOCK';
    err.details = shortages;
    throw err;
  }

  // 5. Execute everything inside ONE atomic SQLite transaction
  const runTx = db.transaction(() => {
    const prefix = input.docType === 'pos_invoice' ? 'HD' : 'DH';
    const orderCode = generateCode(db, prefix, 'sales_orders');

    // Find open shift if not explicitly passed
    let shiftId = input.shiftId ?? null;
    if (!shiftId) {
      const openShift = db
        .prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1")
        .get(user.id) as { id: number } | undefined;
      shiftId = openShift?.id ?? null;
    }

    const isPos = input.docType === 'pos_invoice';

    // Compute exact cost snapshot (expanding assembled combos to sum component costs)
    let orderCostTotal = 0;
    const itemCostSnapshots = pricingEval.lines.map((line) => {
      const expanded = expandProductForStock(db, line.productId, line.qty);
      const lineCost =
        expanded.length > 0
          ? expanded.reduce((s, e) => s + e.costPrice * e.qty, 0)
          : line.costPrice * line.qty;
      orderCostTotal += lineCost;
      return line.qty > 0 ? Math.round(lineCost / line.qty) : line.costPrice;
    });

    const deliveredGoodsTotal = isPos ? goodsNetTotal + taxAmount : 0;
    const confirmedServiceTotal = isPos ? shippingFee + installFee : 0;
    const depositReceived = !isPos ? paidNow : 0;
    const paidTotal = isPos ? Math.min(grandTotal, paidNow + exchangeCreditApplied) : paidNow;
    const debtAmount = isPos ? Math.max(0, netPayableAfterCredit - paidNow) : 0;
    const grossProfit = goodsNetTotal - orderCostTotal;

    const status = isPos ? 'completed' : 'confirmed';
    const deliveryStatus = isPos ? 'delivered' : 'pending';
    const paymentStatus = isPos
      ? debtAmount === 0
        ? 'paid'
        : paidTotal > 0
          ? 'partial'
          : 'unpaid'
      : depositReceived > 0
        ? 'deposit_paid'
        : 'unpaid';
    const installStatus = installFee > 0 ? 'scheduled' : 'none';

    const orderInsert = db
      .prepare(
        `INSERT INTO sales_orders (
          code, doc_type, doc_category, status, delivery_status, payment_status, install_status,
          customer_id, project_id, quotation_id, warehouse_id, price_list_id, shift_id,
          subtotal, item_discount_total, order_discount_type, order_discount_value, order_discount_amount,
          tax_rate, tax_amount, shipping_fee, install_fee, grand_total,
          delivered_goods_total, confirmed_service_total, deposit_received, deposit_applied,
          paid_total, debt_amount, due_date, cost_total, gross_profit,
          idempotency_key, override_approved_by, override_reason, notes, created_by
        ) VALUES (?, ?, 'internal_receipt', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        orderCode,
        input.docType,
        status,
        deliveryStatus,
        paymentStatus,
        installStatus,
        input.customerId ?? null,
        input.projectId ?? null,
        input.quotationId ?? null,
        input.warehouseId,
        input.priceListId ?? null,
        shiftId,
        rawSubtotal,
        itemDiscountTotal,
        orderDiscountType,
        orderDiscountValue,
        orderDiscountAmount,
        taxRate,
        taxAmount,
        shippingFee,
        installFee,
        grandTotal,
        deliveredGoodsTotal,
        confirmedServiceTotal,
        depositReceived,
        paidTotal,
        debtAmount,
        input.dueDate ?? null,
        orderCostTotal,
        grossProfit,
        input.idempotencyKey ?? null,
        overrideApprovedBy,
        overrideReason,
        input.notes ?? '',
        user.id
      );
    const orderId = Number(orderInsert.lastInsertRowid);

    // Insert items + mutate inventory (deduct for POS invoice, reserve for Sales Order)
    for (let i = 0; i < pricingEval.lines.length; i++) {
      const line = pricingEval.lines[i];
      const rawItem = input.items[i];
      const prod = db
        .prepare('SELECT sku, name, product_type, unit, retail_price, warranty_months FROM products WHERE id = ?')
        .get(line.productId) as {
        sku: string;
        name: string;
        product_type: string;
        unit: string;
        retail_price: number;
        warranty_months: number;
      };

      db.prepare(
        `INSERT INTO sales_order_items (
          order_id, room_name, product_id, product_sku, product_name, product_type, unit,
          qty_ordered, qty_reserved, qty_delivered, qty_returned,
          list_price, unit_price, floor_price, cost_price_snapshot,
          discount_amount, allocated_order_discount, net_unit_price, line_total,
          serial_numbers_json, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        orderId,
        rawItem.roomName || 'Chung',
        line.productId,
        prod.sku,
        prod.name,
        prod.product_type,
        prod.unit,
        line.qty,
        isPos ? 0 : line.qty,
        isPos ? line.qty : 0,
        prod.retail_price,
        line.unitPrice,
        line.floorPrice,
        itemCostSnapshots[i],
        line.itemDiscount,
        line.allocatedOrderDiscount,
        line.netUnitPrice,
        line.netLineTotal,
        JSON.stringify(rawItem.serialNumbers ?? []),
        rawItem.note ?? ''
      );

      // Stock movement (expands combo_assembled components cleanly!)
      const expanded = expandProductForStock(db, line.productId, line.qty);
      for (const comp of expanded) {
        if (isPos) {
          mutateStock(db, {
            productId: comp.productId,
            warehouseId: input.warehouseId,
            bucket: 'sellable',
            qtyDelta: -comp.qty,
            voucherType: 'pos_sale',
            voucherId: orderId,
            voucherCode: orderCode,
            unitCost: comp.costPrice,
            reason: comp.isFromCombo
              ? `Xuất bán POS (linh kiện bộ ${comp.parentComboName})`
              : `Xuất bán POS ${orderCode}`,
            createdBy: user.id,
          });
        } else {
          mutateStock(db, {
            productId: comp.productId,
            warehouseId: input.warehouseId,
            bucket: 'reserved',
            qtyDelta: comp.qty,
            voucherType: 'reserve',
            voucherId: orderId,
            voucherCode: orderCode,
            unitCost: comp.costPrice,
            reason: comp.isFromCombo
              ? `Giữ hàng đơn đặt ${orderCode} (bộ ${comp.parentComboName})`
              : `Giữ hàng đơn đặt ${orderCode}`,
            createdBy: user.id,
          });
        }
      }

      // Mark serials if supplied
      if (rawItem.serialNumbers && rawItem.serialNumbers.length > 0) {
        const warrantyEnd = new Date();
        warrantyEnd.setMonth(warrantyEnd.getMonth() + (prod.warranty_months || 24));
        const endStr = warrantyEnd.toISOString().slice(0, 10);
        const startStr = new Date().toISOString().slice(0, 10);
        for (const sn of rawItem.serialNumbers) {
          db.prepare(
            `UPDATE product_serials
             SET status = ?, order_id = ?, customer_id = ?, warranty_start_date = ?, warranty_end_date = ?
             WHERE serial_number = ?`
          ).run(isPos ? 'sold' : 'reserved', orderId, input.customerId ?? null, startStr, endStr, sn);
        }
      }
    }

    // Record payment if any paidNow > 0
    let paymentId: number | null = null;
    if (paidNow > 0) {
      const tendered = Math.max(paidNow, toIntVND(input.tenderedAmount ?? paidNow));
      const changeAmt = isPos && cashAmt > 0 ? Math.max(0, tendered - netPayableAfterCredit) : 0;
      const effectiveCashIn = isPos ? Math.min(cashAmt, Math.max(0, netPayableAfterCredit - bankAmt - cardAmt)) : cashAmt;
      const method =
        input.paymentMethod ??
        ([effectiveCashIn > 0, bankAmt > 0, cardAmt > 0].filter(Boolean).length > 1
          ? 'mixed'
          : bankAmt > 0
            ? 'bank_qr'
            : cardAmt > 0
              ? 'card'
              : 'cash');

      const payRes = recordPaymentAndCashbook(db, {
        paymentType: isPos ? 'sale_payment' : 'deposit',
        direction: 'in',
        method,
        cashAmount: effectiveCashIn,
        bankAmount: bankAmt,
        cardAmount: cardAmt,
        tenderedAmount: tendered,
        changeAmount: changeAmt,
        customerId: input.customerId ?? null,
        projectId: input.projectId ?? null,
        orderId,
        shiftId,
        referenceCode: input.paymentReference || orderCode,
        idempotencyKey: input.idempotencyKey ? `${input.idempotencyKey}:pay` : undefined,
        bankConfirmedBy: bankAmt > 0 ? user.id : null,
        category: isPos ? 'Thu bán hàng POS' : 'Nhận tiền đặt cọc đơn hàng',
        note: isPos ? `Thanh toán hóa đơn ${orderCode}` : `Nhận tiền cọc đơn hàng ${orderCode}`,
        createdBy: user.id,
      });
      paymentId = payRes.paymentId;

      db.prepare(
        `INSERT INTO payment_allocations (payment_id, order_id, project_id, allocated_amount, allocation_type)
         VALUES (?, ?, ?, ?, ?)`
      ).run(paymentId, orderId, input.projectId ?? null, effectiveCashIn + bankAmt + cardAmt, isPos ? 'order_payment' : 'deposit');
    }

    // Customer debt / deposit ledger & total_spent
    if (input.customerId) {
      if (isPos) {
        db.prepare('UPDATE customers SET total_spent = total_spent + ? WHERE id = ?').run(
          netPayableAfterCredit,
          input.customerId
        );
        if (debtAmount > 0) {
          appendCustomerDebtLedger(db, {
            customerId: input.customerId,
            projectId: input.projectId ?? null,
            orderId,
            paymentId,
            entryType: 'delivery_charge',
            debtDelta: debtAmount,
            depositDelta: 0,
            dueDate: input.dueDate ?? null,
            note: `Ghi nợ còn lại hóa đơn ${orderCode}`,
            createdBy: user.id,
          });
        }
      } else if (depositReceived > 0) {
        // Sales Order: track deposit separately, do NOT book full contract value as debt!
        appendCustomerDebtLedger(db, {
          customerId: input.customerId,
          projectId: input.projectId ?? null,
          orderId,
          paymentId,
          entryType: 'deposit_received',
          debtDelta: 0,
          depositDelta: depositReceived,
          note: `Nhận đặt cọc đơn hàng ${orderCode}`,
          createdBy: user.id,
        });
      }
    }

    // If converted from quotation, link quotation
    if (input.quotationId) {
      db.prepare(
        `UPDATE quotations SET status = 'converted', converted_order_id = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(orderId, input.quotationId);
    }

    // Auto-create installation job if install_fee > 0
    if (installFee > 0 && !isPos) {
      const instCode = generateCode(db, 'LD', 'installations');
      db.prepare(
        `INSERT INTO installations (code, order_id, project_id, install_fee_confirmed, status, created_by)
         VALUES (?, ?, ?, 0, 'scheduled', ?)`
      ).run(instCode, orderId, input.projectId ?? null, user.id);
    }

    if (overrideApprovedBy) {
      ctx.writeAuditLog({
        userId: user.id,
        userName: user.full_name,
        action: 'PRICE_OR_DEBT_OVERRIDE',
        entityType: 'sales_order',
        entityId: orderCode,
        after: { grandTotal, violations: pricingEval.violations },
        reason: overrideReason,
        approvedBy: overrideApprovedBy,
      });
    }

    const created = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(orderId) as Record<
      string,
      unknown
    >;
    return { order: created, deduplicated: false };
  });

  return runTx();
}

export interface DeliverBatchInput {
  orderId: number;
  items: Array<{ orderItemId: number; qtyToDeliver: number; packageCount?: number }>;
  driverId?: number | null;
  tripCode?: string;
  scheduledDate?: string;
  timeSlot?: string;
  address?: string;
  receiverName?: string;
  receiverPhone?: string;
  packageCount?: number;
  preDeliveryPhoto?: string;
  proofPhoto?: string;
  receiverSignature?: string;
  // Confirm install fee along with delivery if completing installation
  confirmInstallFee?: boolean;
  // Immediate payment collected on delivery
  paymentMethod?: 'cash' | 'bank_qr' | 'card' | 'mixed';
  cashAmount?: number;
  bankAmount?: number;
  cardAmount?: number;
  bankConfirmed?: boolean;
  paymentReference?: string;
  dueDate?: string | null;
  idempotencyKey?: string;
  notes?: string;
}

/**
 * Delivers a partial or full batch of a Sales Order (Exact Mindmap 02 flow!):
 * 1. Deducts sellable stock & releases reserved stock (expanding combos cleanly)
 * 2. Recognizes delivered goods value (+ optional install fee if confirmed)
 * 3. Offsets unapplied deposit automatically first
 * 4. Records any payment collected on delivery
 * 5. Records remaining unpaid delivered amount as customer debt!
 */
export function deliverOrderBatch(
  ctx: AppContext,
  input: DeliverBatchInput,
  user: AuthUser
): { delivery: Record<string, unknown>; order: Record<string, unknown> } {
  const db = ctx.db;
  const order = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(input.orderId) as
    | Record<string, unknown>
    | undefined;
  if (!order) throw new Error('Không tìm thấy đơn hàng.');
  if (order.status === 'cancelled') throw new Error('Đơn hàng đã bị hủy, không thể giao hàng.');

  const cashAmt = Math.max(0, toIntVND(input.cashAmount ?? 0));
  const bankAmt = Math.max(0, toIntVND(input.bankAmount ?? 0));
  const cardAmt = Math.max(0, toIntVND(input.cardAmount ?? 0));
  const paidNow = cashAmt + bankAmt + cardAmt;

  if (bankAmt > 0 && !input.bankConfirmed) {
    throw new Error('Vui lòng xác nhận thủ công đã nhận tiền chuyển khoản trước khi ghi nhận giao hàng.');
  }

  const tx = db.transaction(() => {
    const delCode = generateCode(db, 'GH', 'deliveries');
    const warehouseId = Number(order.warehouse_id);
    const customerId = order.customer_id ? Number(order.customer_id) : null;
    const projectId = order.project_id ? Number(order.project_id) : null;

    let batchGoodsValue = 0;
    const validatedItems: Array<{
      orderItem: Record<string, unknown>;
      qty: number;
      lineVal: number;
      packageCount: number;
    }> = [];

    for (const reqItem of input.items) {
      if (reqItem.qtyToDeliver <= 0) continue;
      const oi = db
        .prepare('SELECT * FROM sales_order_items WHERE id = ? AND order_id = ?')
        .get(reqItem.orderItemId, input.orderId) as Record<string, unknown> | undefined;
      if (!oi) throw new Error(`Không tìm thấy dòng hàng ID=${reqItem.orderItemId} trong đơn.`);
      const remaining = Number(oi.qty_ordered) - Number(oi.qty_delivered);
      if (reqItem.qtyToDeliver > remaining) {
        throw new Error(
          `Sản phẩm "${oi.product_name}" chỉ còn ${remaining} chưa giao, không thể giao ${reqItem.qtyToDeliver}.`
        );
      }
      const lineVal = Number(oi.net_unit_price) * reqItem.qtyToDeliver;
      batchGoodsValue += lineVal;
      validatedItems.push({
        orderItem: oi,
        qty: reqItem.qtyToDeliver,
        lineVal,
        packageCount: reqItem.packageCount ?? 1,
      });
    }

    if (validatedItems.length === 0) {
      throw new Error('Vui lòng chọn ít nhất một sản phẩm để giao.');
    }

    // Calculate unapplied deposit available to offset this delivery
    const depositReceived = Number(order.deposit_received);
    const depositAppliedBefore = Number(order.deposit_applied);
    const unappliedDeposit = Math.max(0, depositReceived - depositAppliedBefore);

    // Optional install fee recognition if confirmed in this step
    const installFeeToConfirm =
      input.confirmInstallFee && Number(order.confirmed_service_total) < Number(order.install_fee) + Number(order.shipping_fee)
        ? Number(order.install_fee) + Number(order.shipping_fee) - Number(order.confirmed_service_total)
        : 0;

    const batchCharge = batchGoodsValue + installFeeToConfirm;
    const depositUsedNow = Math.min(unappliedDeposit, batchCharge);
    const dueAfterDeposit = Math.max(0, batchCharge - depositUsedNow);
    const newDebtFromBatch = Math.max(0, dueAfterDeposit - paidNow);

    const delInsert = db
      .prepare(
        `INSERT INTO deliveries (
          code, order_id, warehouse_id, trip_code, driver_id, scheduled_date, time_slot,
          address, receiver_name, receiver_phone, package_count, pre_delivery_photo, proof_photo,
          receiver_signature, goods_value, shipping_fee_applied, deposit_applied,
          cod_expected, cod_collected, cod_reconciled, status, notes, created_by, delivered_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'delivered', ?, ?, datetime('now', 'localtime'))`
      )
      .run(
        delCode,
        input.orderId,
        warehouseId,
        input.tripCode ?? '',
        input.driverId ?? null,
        input.scheduledDate ?? new Date().toISOString().slice(0, 10),
        input.timeSlot ?? '',
        input.address ?? '',
        input.receiverName ?? '',
        input.receiverPhone ?? '',
        input.packageCount ?? validatedItems.reduce((s, i) => s + i.packageCount, 0),
        input.preDeliveryPhoto ?? '',
        input.proofPhoto ?? '',
        input.receiverSignature ?? '',
        batchGoodsValue,
        installFeeToConfirm,
        depositUsedNow,
        dueAfterDeposit,
        paidNow,
        paidNow >= dueAfterDeposit ? 1 : 0,
        input.notes ?? '',
        user.id
      );
    const deliveryId = Number(delInsert.lastInsertRowid);

    // Deduct sellable & release reserved for each item (expanding combo components!)
    for (const v of validatedItems) {
      const oi = v.orderItem;
      const productId = Number(oi.product_id);
      const prod = db
        .prepare('SELECT default_location_code FROM products WHERE id = ?')
        .get(productId) as { default_location_code: string } | undefined;

      db.prepare(
        `INSERT INTO delivery_items (delivery_id, order_item_id, product_id, location_code, qty_planned, qty_delivered, package_count, unit_net_price, line_value)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        deliveryId,
        Number(oi.id),
        productId,
        prod?.default_location_code ?? '',
        v.qty,
        v.qty,
        v.packageCount,
        Number(oi.net_unit_price),
        v.lineVal
      );

      const releaseQty = Math.min(Number(oi.qty_reserved), v.qty);
      db.prepare(
        `UPDATE sales_order_items
         SET qty_delivered = qty_delivered + ?,
             qty_reserved = MAX(0, qty_reserved - ?)
         WHERE id = ?`
      ).run(v.qty, releaseQty, Number(oi.id));

      const expanded = expandProductForStock(db, productId, v.qty);
      const expandedRelease = expandProductForStock(db, productId, releaseQty);
      for (let idx = 0; idx < expanded.length; idx++) {
        const comp = expanded[idx];
        const rel = expandedRelease[idx];
        if (rel && rel.qty > 0) {
          mutateStock(db, {
            productId: comp.productId,
            warehouseId,
            bucket: 'reserved',
            qtyDelta: -rel.qty,
            voucherType: 'release',
            voucherId: deliveryId,
            voucherCode: delCode,
            unitCost: comp.costPrice,
            reason: `Nhả giữ hàng khi xuất giao ${delCode} (Đơn ${order.code})`,
            createdBy: user.id,
          });
        }
        mutateStock(db, {
          productId: comp.productId,
          warehouseId,
          bucket: 'sellable',
          qtyDelta: -comp.qty,
          voucherType: 'sale_delivery',
          voucherId: deliveryId,
          voucherCode: delCode,
          unitCost: comp.costPrice,
          reason: `Xuất kho giao hàng ${delCode} (Đơn ${order.code})`,
          createdBy: user.id,
        });
      }
    }

    // Record payment collected on delivery (if any)
    let paymentId: number | null = null;
    if (paidNow > 0) {
      const openShift = db
        .prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1")
        .get(user.id) as { id: number } | undefined;
      const method =
        input.paymentMethod ??
        ([cashAmt > 0, bankAmt > 0, cardAmt > 0].filter(Boolean).length > 1
          ? 'mixed'
          : bankAmt > 0
            ? 'bank_qr'
            : cardAmt > 0
              ? 'card'
              : 'cash');

      const pay = recordPaymentAndCashbook(db, {
        paymentType: 'sale_payment',
        direction: 'in',
        method,
        cashAmount: cashAmt,
        bankAmount: bankAmt,
        cardAmount: cardAmt,
        customerId,
        projectId,
        orderId: input.orderId,
        shiftId: openShift?.id ?? null,
        referenceCode: input.paymentReference || delCode,
        idempotencyKey: input.idempotencyKey,
        bankConfirmedBy: bankAmt > 0 ? user.id : null,
        category: 'Thu tiền giao hàng',
        note: `Thu tiền đợt giao ${delCode} - Đơn ${order.code}`,
        createdBy: user.id,
      });
      paymentId = pay.paymentId;

      db.prepare(
        `INSERT INTO payment_allocations (payment_id, order_id, project_id, allocated_amount, allocation_type)
         VALUES (?, ?, ?, ?, 'order_payment')`
      ).run(paymentId, input.orderId, projectId, paidNow);
    }

    // Update customer debt & deposit ledger
    if (customerId) {
      db.prepare('UPDATE customers SET total_spent = total_spent + ? WHERE id = ?').run(
        batchCharge,
        customerId
      );
      if (depositUsedNow > 0) {
        appendCustomerDebtLedger(db, {
          customerId,
          projectId,
          orderId: input.orderId,
          entryType: 'deposit_applied',
          debtDelta: 0,
          depositDelta: -depositUsedNow,
          note: `Cấn trừ tiền cọc vào đợt giao ${delCode} (Đơn ${order.code})`,
          createdBy: user.id,
        });
      }
      if (newDebtFromBatch > 0) {
        appendCustomerDebtLedger(db, {
          customerId,
          projectId,
          orderId: input.orderId,
          paymentId,
          entryType: 'delivery_charge',
          debtDelta: newDebtFromBatch,
          depositDelta: 0,
          dueDate: input.dueDate ?? (order.due_date as string | null) ?? null,
          note: `Ghi nợ đợt giao ${delCode} (Đơn ${order.code})`,
          createdBy: user.id,
        });
      }
    }

    // Update order aggregate statuses
    const itemStats = db
      .prepare(
        'SELECT SUM(qty_ordered) as ordered, SUM(qty_delivered) as delivered FROM sales_order_items WHERE order_id = ?'
      )
      .get(input.orderId) as { ordered: number; delivered: number };

    const allDelivered = itemStats.delivered >= itemStats.ordered;
    const nextDeliveredGoods = Number(order.delivered_goods_total) + batchGoodsValue;
    const nextConfirmedService = Number(order.confirmed_service_total) + installFeeToConfirm;
    const nextDepositApplied = depositAppliedBefore + depositUsedNow;
    const nextPaidTotal = Number(order.paid_total) + paidNow;
    const nextDebt = Number(order.debt_amount) + newDebtFromBatch;
    const nextInstallStatus = input.confirmInstallFee ? 'accepted' : String(order.install_status);

    const nextDeliveryStatus = allDelivered ? 'delivered' : 'partial';
    const nextPaymentStatus =
      nextDebt === 0 && nextPaidTotal >= Number(order.grand_total)
        ? 'paid'
        : nextPaidTotal > 0
          ? 'partial'
          : 'unpaid';
    const nextOrderStatus =
      allDelivered && nextDebt === 0 && nextPaidTotal >= Number(order.grand_total)
        ? 'completed'
        : allDelivered
          ? 'delivered'
          : 'partial_delivered';

    db.prepare(
      `UPDATE sales_orders
       SET status = ?, delivery_status = ?, payment_status = ?, install_status = ?,
           delivered_goods_total = ?, confirmed_service_total = ?,
           deposit_applied = ?, paid_total = ?, debt_amount = ?,
           due_date = COALESCE(?, due_date),
           updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(
      nextOrderStatus,
      nextDeliveryStatus,
      nextPaymentStatus,
      nextInstallStatus,
      nextDeliveredGoods,
      nextConfirmedService,
      nextDepositApplied,
      nextPaidTotal,
      nextDebt,
      input.dueDate ?? null,
      input.orderId
    );

    if (input.confirmInstallFee) {
      db.prepare(
        `UPDATE installations
         SET status = 'accepted', install_fee_confirmed = ?, accepted_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
         WHERE order_id = ? AND status != 'accepted'`
      ).run(Number(order.install_fee), input.orderId);
    }

    return {
      delivery: db.prepare('SELECT * FROM deliveries WHERE id = ?').get(deliveryId) as Record<string, unknown>,
      order: db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(input.orderId) as Record<string, unknown>,
    };
  });

  return tx();
}

export interface CollectDebtInput {
  customerId: number;
  orderId?: number | null;
  projectId?: number | null;
  method: 'cash' | 'bank_qr' | 'card' | 'mixed';
  cashAmount: number;
  bankAmount: number;
  cardAmount: number;
  bankConfirmed?: boolean;
  referenceCode?: string;
  idempotencyKey?: string;
  note?: string;
}

/**
 * Collects customer debt — updates debt ledger & cashbook ONLY.
 * NEVER deducts inventory again and NEVER double-counts sales revenue!
 */
export function collectCustomerDebt(
  ctx: AppContext,
  input: CollectDebtInput,
  user: AuthUser
): { paymentId: number; code: string; deduplicated: boolean; remainingCustomerDebt: number } {
  const db = ctx.db;
  const cashAmt = Math.max(0, toIntVND(input.cashAmount));
  const bankAmt = Math.max(0, toIntVND(input.bankAmount));
  const cardAmt = Math.max(0, toIntVND(input.cardAmount));
  const amount = cashAmt + bankAmt + cardAmt;

  if (amount <= 0) throw new Error('Số tiền thu nợ phải lớn hơn 0.');
  if (bankAmt > 0 && !input.bankConfirmed) {
    throw new Error('Vui lòng xác nhận thủ công đã nhận chuyển khoản trước khi lập phiếu thu nợ.');
  }

  const tx = db.transaction(() => {
    const openShift = db
      .prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1")
      .get(user.id) as { id: number } | undefined;

    const pay = recordPaymentAndCashbook(db, {
      paymentType: 'debt_collection',
      direction: 'in',
      method: input.method,
      cashAmount: cashAmt,
      bankAmount: bankAmt,
      cardAmount: cardAmt,
      customerId: input.customerId,
      projectId: input.projectId ?? null,
      orderId: input.orderId ?? null,
      shiftId: openShift?.id ?? null,
      referenceCode: input.referenceCode ?? '',
      idempotencyKey: input.idempotencyKey,
      bankConfirmedBy: bankAmt > 0 ? user.id : null,
      category: 'Thu công nợ khách hàng',
      note: input.note || 'Thu công nợ khách hàng',
      createdBy: user.id,
    });

    if (pay.deduplicated) {
      const cust = db
        .prepare('SELECT debt_balance FROM customers WHERE id = ?')
        .get(input.customerId) as { debt_balance: number };
      return {
        paymentId: pay.paymentId,
        code: pay.code,
        deduplicated: true,
        remainingCustomerDebt: cust.debt_balance,
      };
    }

    // Allocate across target order (or FIFO oldest unpaid orders of this customer)
    let remainingToAllocate = amount;
    const targetOrders = input.orderId
      ? (db
          .prepare('SELECT id, debt_amount, paid_total, grand_total, delivery_status, project_id FROM sales_orders WHERE id = ? AND debt_amount > 0')
          .all(input.orderId) as Array<{
          id: number;
          debt_amount: number;
          paid_total: number;
          grand_total: number;
          delivery_status: string;
          project_id: number | null;
        }>)
      : (db
          .prepare(
            `SELECT id, debt_amount, paid_total, grand_total, delivery_status, project_id
             FROM sales_orders
             WHERE customer_id = ? AND debt_amount > 0 AND status != 'cancelled'
             ORDER BY created_at ASC`
          )
          .all(input.customerId) as Array<{
          id: number;
          debt_amount: number;
          paid_total: number;
          grand_total: number;
          delivery_status: string;
          project_id: number | null;
        }>);

    for (const ord of targetOrders) {
      if (remainingToAllocate <= 0) break;
      const alloc = Math.min(remainingToAllocate, ord.debt_amount);
      const nextDebt = ord.debt_amount - alloc;
      const nextPaid = ord.paid_total + alloc;
      const nextPayStatus = nextDebt === 0 && nextPaid >= ord.grand_total ? 'paid' : 'partial';
      const nextOrderStatus =
        ord.delivery_status === 'delivered' && nextDebt === 0 && nextPaid >= ord.grand_total
          ? 'completed'
          : undefined;

      db.prepare(
        `UPDATE sales_orders
         SET debt_amount = ?, paid_total = ?, payment_status = ?,
             status = COALESCE(?, status),
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(nextDebt, nextPaid, nextPayStatus, nextOrderStatus ?? null, ord.id);

      db.prepare(
        `INSERT INTO payment_allocations (payment_id, order_id, project_id, allocated_amount, allocation_type)
         VALUES (?, ?, ?, ?, 'debt_collection')`
      ).run(pay.paymentId, ord.id, ord.project_id ?? input.projectId ?? null, alloc);

      remainingToAllocate -= alloc;
    }

    const ledgerRes = appendCustomerDebtLedger(db, {
      customerId: input.customerId,
      projectId: input.projectId ?? null,
      orderId: input.orderId ?? null,
      paymentId: pay.paymentId,
      entryType: 'payment_received',
      debtDelta: -amount,
      depositDelta: 0,
      note: input.note || `Thu công nợ phiếu ${pay.code}`,
      createdBy: user.id,
    });

    return {
      paymentId: pay.paymentId,
      code: pay.code,
      deduplicated: false,
      remainingCustomerDebt: ledgerRes.debtBalance,
    };
  });

  return tx();
}

export interface ReturnOrderInput {
  originalOrderId: number;
  returnType: 'return' | 'exchange';
  refundMethod: RefundMethod;
  items: Array<{
    orderItemId: number;
    quantity: number;
    condition: 'sellable' | 'defective' | 'inspection';
    note?: string;
  }>;
  reason: string;
  managerApproval?: { username: string; secret: string };
}

function requireRefundApproval(
  ctx: AppContext,
  user: AuthUser,
  approval: ReturnOrderInput['managerApproval']
): number {
  const permission = PERMISSIONS.RETURNS_APPROVE_REFUND;
  if (user.permissions.includes(permission)) return user.id;

  const check = approval && ctx.verifyManagerApproval(approval.username, approval.secret, permission);
  if (check?.ok && check.approver) return check.approver.id;
  throw Object.assign(
    new Error(check?.error || 'Hoàn tiền trả hàng cần quyền duyệt hoàn tiền hoặc xác nhận của quản lý.'),
    { statusCode: 403, code: 'REFUND_APPROVAL_REQUIRED' }
  );
}

/**
 * Processes partial or full return/exchange:
 * - Enforces qty <= qty_delivered - qty_returned (cannot return more than delivered!)
 * - Refunds at actual net unit price after discounts
 * - Routes stock to sellable / defective / inspection bucket (expands combo components!)
 * - Handles cash refund, bank transfer refund, or customer debt reduction
 */
export function processReturnOrder(
  ctx: AppContext,
  input: ReturnOrderInput,
  user: AuthUser
): Record<string, unknown> {
  const db = ctx.db;
  const tx = db.transaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(input.originalOrderId) as
      | Record<string, unknown>
      | undefined;
    if (!order) throw new Error('Không tìm thấy hóa đơn gốc.');
    if (order.status === 'cancelled') throw new Error('Hóa đơn gốc đã bị hủy.');

    const retCode = generateCode(db, 'TH', 'returns');
    const warehouseId = Number(order.warehouse_id);
    const customerId = order.customer_id ? Number(order.customer_id) : null;

    let totalReturnValue = 0;
    const validated: Array<{
      oi: Record<string, unknown>;
      qty: number;
      condition: 'sellable' | 'defective' | 'inspection';
      unitRefund: number;
      lineRefund: number;
      note: string;
    }> = [];

    // One invoice line may be split across several stock conditions.
    const requestedByLine = new Map<number, number>();
    for (const reqItem of input.items) {
      if (!Number.isSafeInteger(reqItem.quantity) || reqItem.quantity <= 0) {
        throw new Error('Số lượng trả phải là số nguyên dương.');
      }
      const oi = db
        .prepare('SELECT * FROM sales_order_items WHERE id = ? AND order_id = ?')
        .get(reqItem.orderItemId, input.originalOrderId) as Record<string, unknown> | undefined;
      if (!oi) throw new Error(`Không tìm thấy sản phẩm dòng ID=${reqItem.orderItemId} trong hóa đơn gốc.`);

      const returnable = Number(oi.qty_delivered) - Number(oi.qty_returned);
      const requested = (requestedByLine.get(reqItem.orderItemId) ?? 0) + reqItem.quantity;
      if (requested > returnable) {
        throw new Error(
          `Sản phẩm "${oi.product_name}" chỉ có thể trả tối đa ${returnable} (đã giao ${oi.qty_delivered}, đã trả trước đó ${oi.qty_returned}).`
        );
      }
      requestedByLine.set(reqItem.orderItemId, requested);
      const unitRefund = Number(oi.net_unit_price);
      const lineRefund = unitRefund * reqItem.quantity;
      totalReturnValue += lineRefund;
      validated.push({
        oi,
        qty: reqItem.quantity,
        condition: reqItem.condition,
        unitRefund,
        lineRefund,
        note: reqItem.note ?? '',
      });
    }

    if (validated.length === 0) {
      throw new Error('Vui lòng chọn ít nhất một sản phẩm để đổi/trả.');
    }

    const { debtReduced, cashOrBankRefund } = calculateReturnSettlement(
      totalReturnValue, Number(order.debt_amount), input.refundMethod
    );

    // A debt credit can still pay out cash when the return exceeds the balance.
    const approvedBy = cashOrBankRefund > 0 ? requireRefundApproval(ctx, user, input.managerApproval) : null;

    const retInsert = db
      .prepare(
        `INSERT INTO returns (
          code, original_order_id, customer_id, warehouse_id, return_type, refund_method,
          total_return_value, refund_amount, debt_reduced_amount, reason, approved_by, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        retCode,
        input.originalOrderId,
        customerId,
        warehouseId,
        input.returnType,
        input.refundMethod,
        totalReturnValue,
        cashOrBankRefund,
        debtReduced,
        input.reason,
        approvedBy,
        user.id
      );
    const returnId = Number(retInsert.lastInsertRowid);

    for (const v of validated) {
      const productId = Number(v.oi.product_id);
      db.prepare(
        `INSERT INTO return_items (return_id, order_item_id, product_id, quantity, unit_refund_price, line_refund_total, condition, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(returnId, Number(v.oi.id), productId, v.qty, v.unitRefund, v.lineRefund, v.condition, v.note);

      db.prepare('UPDATE sales_order_items SET qty_returned = qty_returned + ? WHERE id = ?').run(
        v.qty,
        Number(v.oi.id)
      );

      // Return into sellable, defective, or inspection bucket (expanding combo components!)
      const expanded = expandProductForStock(db, productId, v.qty);
      for (const comp of expanded) {
        mutateStock(db, {
          productId: comp.productId,
          warehouseId,
          bucket: v.condition,
          qtyDelta: comp.qty,
          voucherType: 'return_in',
          voucherId: returnId,
          voucherCode: retCode,
          unitCost: comp.costPrice,
          reason: `Nhập hàng trả ${retCode} từ đơn ${order.code} (tình trạng: ${v.condition})`,
          createdBy: user.id,
          approvedBy,
        });
      }
    }

    // Reduce debt if applicable
    if (debtReduced > 0 && customerId) {
      db.prepare('UPDATE sales_orders SET debt_amount = MAX(0, debt_amount - ?) WHERE id = ?').run(
        debtReduced,
        input.originalOrderId
      );
      appendCustomerDebtLedger(db, {
        customerId,
        projectId: order.project_id ? Number(order.project_id) : null,
        orderId: input.originalOrderId,
        entryType: 'return_credit',
        debtDelta: -debtReduced,
        depositDelta: 0,
        note: `Giảm công nợ do trả hàng ${retCode}`,
        createdBy: user.id,
      });
    }

    // Cash or Bank refund
    if (cashOrBankRefund > 0) {
      const openShift = db
        .prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1")
        .get(user.id) as { id: number } | undefined;
      const isBank = input.refundMethod === 'bank_qr';
      recordPaymentAndCashbook(db, {
        paymentType: 'refund',
        direction: 'out',
        method: isBank ? 'bank_qr' : 'cash',
        cashAmount: isBank ? 0 : cashOrBankRefund,
        bankAmount: isBank ? cashOrBankRefund : 0,
        cardAmount: 0,
        customerId,
        orderId: input.originalOrderId,
        shiftId: openShift?.id ?? null,
        referenceCode: retCode,
        category: 'Hoàn tiền trả hàng',
        note: `Hoàn tiền phiếu trả ${retCode} (Đơn ${order.code})`,
        createdBy: user.id,
      });
    }

    ctx.writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      action: 'PROCESS_RETURN',
      entityType: 'return',
      entityId: retCode,
      after: { originalOrderId: input.originalOrderId, totalReturnValue, cashOrBankRefund, debtReduced },
      reason: input.reason,
      approvedBy,
    });

    return db.prepare('SELECT * FROM returns WHERE id = ?').get(returnId) as Record<string, unknown>;
  });

  return tx();
}

export function settleExchangeExcess(
  ctx: AppContext,
  params: {
    returnId: number;
    returnCode: string;
    originalOrderId: number;
    originalOrderCode: string;
    originalOrderDebt: number;
    customerId: number | null;
    projectId: number | null;
    excessCredit: number;
    refundMethod: 'cash' | 'bank_qr' | 'reduce_debt';
    managerApproval?: { username: string; secret: string };
  },
  user: AuthUser
): { debtReduced: number; cashOrBankRefund: number; approvedBy: number | null } {
  const excess = Math.max(0, toIntVND(params.excessCredit));
  if (excess <= 0) {
    return { debtReduced: 0, cashOrBankRefund: 0, approvedBy: null };
  }

  const db = ctx.db;
  const { debtReduced, cashOrBankRefund } = calculateReturnSettlement(
    excess,
    params.originalOrderDebt,
    params.refundMethod
  );
  const approvedBy =
    cashOrBankRefund > 0 ? requireRefundApproval(ctx, user, params.managerApproval) : null;

  if (debtReduced > 0 && params.customerId) {
    db.prepare('UPDATE sales_orders SET debt_amount = MAX(0, debt_amount - ?) WHERE id = ?').run(
      debtReduced,
      params.originalOrderId
    );
    appendCustomerDebtLedger(db, {
      customerId: params.customerId,
      projectId: params.projectId,
      orderId: params.originalOrderId,
      entryType: 'return_credit',
      debtDelta: -debtReduced,
      depositDelta: 0,
      note: `Giảm công nợ từ chênh lệch thừa đổi hàng ${params.returnCode}`,
      createdBy: user.id,
    });
  }

  if (cashOrBankRefund > 0) {
    const openShift = db
      .prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1")
      .get(user.id) as { id: number } | undefined;
    const isBank = params.refundMethod === 'bank_qr';
    recordPaymentAndCashbook(db, {
      paymentType: 'refund',
      direction: 'out',
      method: isBank ? 'bank_qr' : 'cash',
      cashAmount: isBank ? 0 : cashOrBankRefund,
      bankAmount: isBank ? cashOrBankRefund : 0,
      cardAmount: 0,
      customerId: params.customerId,
      orderId: params.originalOrderId,
      shiftId: openShift?.id ?? null,
      referenceCode: params.returnCode,
      category: 'Hoàn chênh lệch đổi hàng',
      note: `Hoàn tiền thừa đổi hàng ${params.returnCode} (Đơn ${params.originalOrderCode})`,
      createdBy: user.id,
    });
  }

  db.prepare(
    `UPDATE returns
     SET refund_method = ?, refund_amount = ?, debt_reduced_amount = ?, approved_by = COALESCE(?, approved_by)
     WHERE id = ?`
  ).run(params.refundMethod, cashOrBankRefund, debtReduced, approvedBy, params.returnId);

  return { debtReduced, cashOrBankRefund, approvedBy };
}

/**
 * Voids/cancels a finalized order using reversal entries (never hard-deletes finalized documents!).
 */
export function voidOrder(
  ctx: AppContext,
  orderId: number,
  reason: string,
  user: AuthUser
): Record<string, unknown> {
  const db = ctx.db;
  const order = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(orderId) as
    | Record<string, unknown>
    | undefined;
  if (!order) throw new Error('Không tìm thấy đơn hàng/hóa đơn.');
  if (order.status === 'cancelled') throw new Error('Chứng từ này đã được hủy trước đó.');

  const tx = db.transaction(() => {
    const warehouseId = Number(order.warehouse_id);
    const items = db
      .prepare('SELECT * FROM sales_order_items WHERE order_id = ?')
      .all(orderId) as Array<Record<string, unknown>>;

    for (const item of items) {
      const productId = Number(item.product_id);
      const qtyReserved = Number(item.qty_reserved);
      const netDelivered = Math.max(0, Number(item.qty_delivered) - Number(item.qty_returned));

      if (qtyReserved > 0) {
        const exp = expandProductForStock(db, productId, qtyReserved);
        for (const c of exp) {
          mutateStock(db, {
            productId: c.productId,
            warehouseId,
            bucket: 'reserved',
            qtyDelta: -c.qty,
            voucherType: 'void_reversal',
            voucherId: orderId,
            voucherCode: `HUY-${order.code}`,
            unitCost: c.costPrice,
            reason: `Nhả giữ hàng do hủy đơn ${order.code}: ${reason}`,
            createdBy: user.id,
          });
        }
      }

      if (netDelivered > 0) {
        const exp = expandProductForStock(db, productId, netDelivered);
        for (const c of exp) {
          mutateStock(db, {
            productId: c.productId,
            warehouseId,
            bucket: 'sellable',
            qtyDelta: c.qty,
            voucherType: 'void_reversal',
            voucherId: orderId,
            voucherCode: `HUY-${order.code}`,
            unitCost: c.costPrice,
            reason: `Hoàn nhập kho do hủy hóa đơn ${order.code}: ${reason}`,
            createdBy: user.id,
          });
        }
      }

      db.prepare('UPDATE sales_order_items SET qty_reserved = 0 WHERE id = ?').run(Number(item.id));
    }

    // Reverse unpaid customer debt & unapplied deposit
    const customerId = order.customer_id ? Number(order.customer_id) : null;
    const debt = Number(order.debt_amount);
    const unappliedDeposit = Math.max(0, Number(order.deposit_received) - Number(order.deposit_applied));
    if (customerId && (debt > 0 || unappliedDeposit > 0)) {
      appendCustomerDebtLedger(db, {
        customerId,
        projectId: order.project_id ? Number(order.project_id) : null,
        orderId,
        entryType: 'void_reversal',
        debtDelta: -debt,
        depositDelta: -unappliedDeposit,
        note: `Đảo công nợ/cọc do hủy chứng từ ${order.code}: ${reason}`,
        createdBy: user.id,
      });
    }

    db.prepare(
      `UPDATE sales_orders
       SET status = 'cancelled', debt_amount = 0, notes = notes || char(10) || '[HỦY] ' || ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(reason, orderId);

    ctx.writeAuditLog({
      userId: user.id,
      userName: user.full_name,
      action: 'VOID_ORDER',
      entityType: 'sales_order',
      entityId: String(order.code),
      before: { status: order.status, grand_total: order.grand_total, debt_amount: order.debt_amount },
      after: { status: 'cancelled' },
      reason,
    });

    return db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(orderId) as Record<string, unknown>;
  });

  return tx();
}
