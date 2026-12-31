import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  FolderOpen,
  Monitor,
  QrCode,
} from 'lucide-react';
import { api, ApiError } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import {
  Button,
  Input,
  ManagerApprovalModal,
  Modal,
  Select,
  TouchNumpad,
} from '@renderer/components/ui/Primitives';
import { PosCatalogPanel, type PosProduct } from '@renderer/components/pos/PosCatalogPanel';
import { PosCartPanel, type CartItem, type CartTab } from '@renderer/components/pos/PosCartPanel';
import { PosShiftModal } from '@renderer/components/pos/PosShiftModal';
import { buildQuotationA4Html, buildReceiptHtml, generateQrDataUrl } from '@renderer/lib/print-templates';
import { formatVND, toIntVND } from '@shared/utils/vietnamese';

function createEmptyTab(index: number): CartTab {
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: `Đơn ${index}`,
    customerId: null,
    customerName: 'Khách lẻ',
    customerPhone: '',
    projectId: null,
    priceListId: null,
    items: [],
    orderDiscountType: 'amount',
    orderDiscountValue: 0,
    shippingFee: 0,
    installFee: 0,
    taxRate: 0,
    notes: '',
  };
}

export const PosPage: React.FC = () => {
  const qc = useQueryClient();
  const { user, settings, setActivePage, addToast, openPrintPreview, triggerPaymentSuccess, hasPermission } =
    useAppStore();

  const [tabs, setTabs] = useState<CartTab[]>([createEmptyTab(1)]);
  const [activeTabIdx, setActiveTabIdx] = useState(0);
  const [lastScannedId, setLastScannedId] = useState<number | null>(null);
  const activeTab = tabs[activeTabIdx] ?? tabs[0];

  // Catalog filters
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [colorFilter, setColorFilter] = useState('');
  const [specFlushCenter, setSpecFlushCenter] = useState('');
  const [specMountType, setSpecMountType] = useState('');
  const [warehouseId, setWarehouseId] = useState<number>(1);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Checkout state
  const [payModalOpen, setPayModalOpen] = useState(false);
  const [payMode, setPayMode] = useState<'pos_invoice' | 'sales_order'>('pos_invoice');
  const [autoPrintAfterPay, setAutoPrintAfterPay] = useState(false);
  const [cashAmount, setCashAmount] = useState(0);
  const [bankAmount, setBankAmount] = useState(0);
  const [cardAmount, setCardAmount] = useState(0);
  const [bankConfirmed, setBankConfirmed] = useState(false);
  const [dueDate, setDueDate] = useState('');
  const [vietQrImg, setVietQrImg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState('');

  // Sub-modals
  const [approvalState, setApprovalState] = useState<{
    open: boolean;
    title: string;
    description: string;
    details: Array<{ label: string; value: string }>;
  }>({ open: false, title: '', description: '', details: [] });
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustGroup, setNewCustGroup] = useState<'retail' | 'plumber' | 'contractor' | 'dealer' | 'vip'>('retail');
  const [draftsModalOpen, setDraftsModalOpen] = useState(false);
  const [draftPhoneSearch, setDraftPhoneSearch] = useState('');
  const [accessoriesModal, setAccessoriesModal] = useState<{ productName: string; list: Array<Record<string, unknown>> } | null>(null);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);

  // Serial picker modal for track_serial=1 items
  const [serialModal, setSerialModal] = useState<{ itemIdx: number; item: CartItem; available: Array<{ serial_number: string }> } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const custSelectRef = useRef<HTMLSelectElement>(null);
  const priceListSelectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 150);
    return () => clearTimeout(t);
  }, [search]);

  // Restore saved SQLite draft carts after power loss
  useEffect(() => {
    api
      .get<Array<{ id: string; payload_json: string }>>('/api/pos/drafts')
      .then((rows) => {
        if (rows.length > 0) {
          const restored: CartTab[] = [];
          for (const r of rows.slice(0, 6)) {
            try {
              const parsed = JSON.parse(r.payload_json) as CartTab;
              parsed.items = (parsed.items || []).map((i) => ({ ...i, serialNumbers: i.serialNumbers || [] }));
              restored.push(parsed);
            } catch {
              // ignore corrupt draft
            }
          }
          if (restored.length > 0) {
            setTabs(restored);
            setActiveTabIdx(0);
          }
        }
      })
      .catch(() => {});
  }, []);

  // Auto-save active cart to SQLite
  useEffect(() => {
    if (!activeTab || activeTab.items.length === 0) return;
    const t = setTimeout(() => {
      api
        .post('/api/pos/drafts', {
          id: activeTab.id,
          label: activeTab.label,
          customerId: activeTab.customerId,
          customerPhone: activeTab.customerPhone,
          projectId: activeTab.projectId,
          priceListId: activeTab.priceListId,
          warehouseId,
          payload: activeTab,
        })
        .catch(() => {});
    }, 450);
    return () => clearTimeout(t);
  }, [activeTab, warehouseId]);

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get<Array<{ id: number; name: string; is_default: number }>>('/api/warehouses'),
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/categories'),
  });
  const { data: brands = [] } = useQuery({
    queryKey: ['brands'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/brands'),
  });
  const { data: priceLists = [] } = useQuery({
    queryKey: ['price-lists'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/price-lists'),
  });
  const { data: customersRes } = useQuery({
    queryKey: ['customers-pos'],
    queryFn: () => api.get<{ items: Array<{ id: number; name: string; phone: string; price_list_id: number | null }> }>('/api/customers?limit=200'),
  });
  const { data: projects = [] } = useQuery({
    queryKey: ['projects-pos', activeTab?.customerId],
    queryFn: () =>
      api.get<Array<{ id: number; name: string; customer_id: number; price_list_id: number | null }>>(
        activeTab?.customerId ? `/api/projects?customerId=${activeTab.customerId}` : '/api/projects'
      ),
  });
  const { data: shiftRes, refetch: refetchShift } = useQuery({
    queryKey: ['current-shift'],
    queryFn: () => api.get<{ shift: Record<string, unknown> | null }>('/api/shifts/current'),
  });
  const currentShift = shiftRes?.shift ?? null;

  useEffect(() => {
    if (warehouses.length > 0 && !warehouses.some((w) => w.id === warehouseId)) {
      const def = warehouses.find((w) => w.is_default) || warehouses[0];
      setWarehouseId(def.id);
    }
  }, [warehouses, warehouseId]);

  const productParams = new URLSearchParams({ warehouseId: String(warehouseId), limit: '80' });
  if (debouncedSearch) productParams.set('search', debouncedSearch);
  if (categoryId) productParams.set('categoryId', categoryId);
  if (brandId) productParams.set('brandId', brandId);
  if (colorFilter) productParams.set('color', colorFilter);
  if (specFlushCenter) productParams.set('specFlushCenter', specFlushCenter);
  if (specMountType) productParams.set('specMountType', specMountType);
  if (activeTab?.priceListId) productParams.set('priceListId', String(activeTab.priceListId));
  if (activeTab?.customerId) productParams.set('customerId', String(activeTab.customerId));
  if (activeTab?.projectId) productParams.set('projectId', String(activeTab.projectId));

  const { data: productsRes } = useQuery({
    queryKey: ['pos-products', productParams.toString()],
    queryFn: () => api.get<{ items: PosProduct[] }>(`/api/products?${productParams.toString()}`),
  });
  const products = productsRes?.items ?? [];

  const updateActiveTab = useCallback(
    (updater: (t: CartTab) => CartTab) => {
      setTabs((prev) => prev.map((t, idx) => (idx === activeTabIdx ? updater(t) : t)));
    },
    [activeTabIdx]
  );

  const totals = useMemo(() => {
    const subtotal = activeTab.items.reduce((s, i) => s + toIntVND(i.unitPrice) * i.qty, 0);
    const itemDiscount = activeTab.items.reduce((s, i) => s + Math.max(0, toIntVND(i.discountAmount)), 0);
    const afterItem = Math.max(0, subtotal - itemDiscount);
    const orderDiscount =
      activeTab.orderDiscountType === 'percent'
        ? Math.round((afterItem * Math.min(100, Math.max(0, activeTab.orderDiscountValue))) / 100)
        : Math.min(afterItem, Math.max(0, toIntVND(activeTab.orderDiscountValue)));
    const netGoods = Math.max(0, afterItem - orderDiscount);
    const taxAmount = Math.round((netGoods * Math.max(0, activeTab.taxRate)) / 100);
    const grandTotal = netGoods + taxAmount + toIntVND(activeTab.shippingFee) + toIntVND(activeTab.installFee);
    return { subtotal, itemDiscount, orderDiscount, netGoods, taxAmount, grandTotal };
  }, [activeTab]);

  // Customer Display sync
  useEffect(() => {
    if (!window.smartpos) return;
    window.smartpos
      .updateCustomerDisplay({
        storeName: settings?.store_name || 'SMART POS',
        items: activeTab.items.map((i) => ({
          name: i.name,
          qty: i.qty,
          price: i.unitPrice,
          total: i.unitPrice * i.qty - i.discountAmount,
        })),
        total: totals.grandTotal,
        paid: cashAmount + bankAmount + cardAmount,
        change: Math.max(0, cashAmount + bankAmount + cardAmount - totals.grandTotal),
        qrDataUrl: vietQrImg,
      })
      .catch(() => {});
  }, [activeTab.items, totals.grandTotal, cashAmount, bankAmount, cardAmount, vietQrImg, settings?.store_name]);

  const addProductToCart = useCallback(
    (prod: PosProduct) => {
      if (prod.available_qty <= 0 && !settings?.allow_negative_stock && prod.product_type !== 'service') {
        addToast({ type: 'warning', title: 'Hết hàng khả dụng', message: `${prod.name} hiện không còn tồn bán tại kho đã chọn.` });
        return;
      }
      setLastScannedId(prod.id);
      setTimeout(() => setLastScannedId((cur) => (cur === prod.id ? null : cur)), 700);

      updateActiveTab((tab) => {
        const existingIdx = tab.items.findIndex((i) => i.productId === prod.id);
        if (existingIdx >= 0) {
          const nextItems = [...tab.items];
          nextItems[existingIdx] = { ...nextItems[existingIdx], qty: nextItems[existingIdx].qty + 1 };
          return { ...tab, items: nextItems };
        }
        return {
          ...tab,
          items: [
            ...tab.items,
            {
              productId: prod.id,
              sku: prod.sku,
              name: prod.name,
              unit: prod.unit,
              roomName: 'Chung',
              qty: 1,
              unitPrice: prod.effective_price ?? prod.retail_price,
              floorPrice: prod.floor_price,
              discountAmount: 0,
              availableQty: prod.available_qty,
              trackSerial: prod.track_serial,
              serialNumbers: [],
              specsWarning: prod.spec?.needs_tech_check ? String(prod.spec?.tech_check_note || 'Cần thợ kiểm tra kỹ thuật') : undefined,
            },
          ],
        };
      });
    },
    [addToast, settings?.allow_negative_stock, updateActiveTab]
  );

  const handleSearchKeyDown = useCallback(
    async (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' && search.trim()) {
        e.preventDefault();
        const q = search.trim();
        const exact = products.find(
          (p) => p.barcode === q || p.sku.toLowerCase() === q.toLowerCase() || p.manufacturer_code?.toLowerCase() === q.toLowerCase()
        );
        if (exact) {
          addProductToCart(exact);
          setSearch('');
          return;
        }
        try {
          const res = await api.get<{ items: PosProduct[] }>(
            `/api/products?warehouseId=${warehouseId}&search=${encodeURIComponent(q)}&limit=5`
          );
          const hit =
            res.items.find((p) => p.barcode === q || p.sku.toLowerCase() === q.toLowerCase()) ||
            (res.items.length === 1 ? res.items[0] : null);
          if (hit) {
            addProductToCart(hit);
            setSearch('');
          }
        } catch {
          // ignore
        }
      }
    },
    [search, products, addProductToCart, warehouseId]
  );

  const refreshCartPrices = useCallback(
    async (nextPriceListId: number | null, nextCustomerId: number | null, nextProjectId: number | null) => {
      if (activeTab.items.length === 0) return;
      try {
        const resolved = await api.post<Array<{ productId: number; resolvedPrice: number }>>('/api/pricing/resolve', {
          productIds: activeTab.items.map((i) => i.productId),
          priceListId: nextPriceListId,
          customerId: nextCustomerId,
          projectId: nextProjectId,
        });
        const priceMap = new Map(resolved.map((r) => [r.productId, r.resolvedPrice]));
        updateActiveTab((tab) => ({
          ...tab,
          items: tab.items.map((i) => ({ ...i, unitPrice: priceMap.get(i.productId) ?? i.unitPrice })),
        }));
      } catch {
        // ignore
      }
    },
    [activeTab.items, updateActiveTab]
  );

  const openCheckoutModal = useCallback(
    (mode: 'pos_invoice' | 'sales_order', printAfter: boolean) => {
      if (activeTab.items.length === 0) {
        addToast({ type: 'warning', title: 'Giỏ hàng đang trống' });
        return;
      }
      setPayMode(mode);
      setAutoPrintAfterPay(printAfter);
      const defaultPay = mode === 'sales_order' ? Math.round((totals.grandTotal * 0.3) / 10000) * 10000 : totals.grandTotal;
      setCashAmount(defaultPay);
      setBankAmount(0);
      setCardAmount(0);
      setBankConfirmed(false);
      setVietQrImg('');
      setIdempotencyKey(`pos-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
      setPayModalOpen(true);
    },
    [activeTab.items.length, addToast, totals.grandTotal]
  );

  const handleGenerateVietQR = async () => {
    const amt = bankAmount > 0 ? bankAmount : Math.max(0, totals.grandTotal - cashAmount - cardAmount);
    if (amt <= 0) return;
    try {
      const res = await api.post<{ payload: string }>('/api/sales/vietqr', {
        amount: amt,
        description: `TT ${activeTab.label} ${activeTab.customerPhone || ''}`.trim(),
      });
      const dataUrl = await generateQrDataUrl(res.payload, 220);
      setBankAmount(amt);
      if (cashAmount + amt > totals.grandTotal) {
        setCashAmount(Math.max(0, totals.grandTotal - amt - cardAmount));
      }
      setVietQrImg(dataUrl);
    } catch (err) {
      addToast({
        type: 'warning',
        title: 'Không thể tạo mã VietQR',
        message: err instanceof Error ? err.message : 'Vui lòng cấu hình tài khoản ngân hàng trong Cài đặt.',
      });
    }
  };

  const submitCheckout = async (managerApproval?: { username: string; secret: string; reason: string }) => {
    if (submitting) return;
    setSubmitting(true);
    try {
      const paidNow = cashAmount + bankAmount + cardAmount;
      const res = await api.post<{ order: Record<string, unknown>; deduplicated: boolean }>('/api/sales/orders', {
        docType: payMode,
        customerId: activeTab.customerId,
        projectId: activeTab.projectId,
        warehouseId,
        priceListId: activeTab.priceListId,
        shiftId: currentShift ? Number(currentShift.id) : null,
        items: activeTab.items.map((i) => ({
          productId: i.productId,
          roomName: i.roomName,
          qty: i.qty,
          unitPrice: i.unitPrice,
          discountAmount: i.discountAmount,
          serialNumbers: i.serialNumbers,
        })),
        orderDiscountType: activeTab.orderDiscountType,
        orderDiscountValue: activeTab.orderDiscountValue,
        taxRate: activeTab.taxRate,
        shippingFee: activeTab.shippingFee,
        installFee: activeTab.installFee,
        cashAmount,
        bankAmount,
        cardAmount,
        tenderedAmount: paidNow,
        bankConfirmed: bankAmount > 0 ? bankConfirmed : undefined,
        dueDate: dueDate || null,
        notes: activeTab.notes,
        idempotencyKey,
        managerApproval,
      });

      setPayModalOpen(false);
      setApprovalState((s) => ({ ...s, open: false }));
      triggerPaymentSuccess(
        payMode === 'pos_invoice'
          ? `Thanh toán thành công (${res.order.code})`
          : `Đã chốt đơn & giữ hàng (${res.order.code})`
      );

      if (cashAmount > 0 && settings?.cash_drawer_enabled && window.smartpos) {
        void window.smartpos.openCashDrawer(settings.printer_receipt_name);
      }

      await api.delete(`/api/pos/drafts/${activeTab.id}`).catch(() => {});
      const finishedTabItems = activeTab.items;

      if (tabs.length > 1) {
        setTabs((prev) => prev.filter((_, idx) => idx !== activeTabIdx));
        setActiveTabIdx((idx) => Math.max(0, idx - 1));
      } else {
        setTabs([createEmptyTab(1)]);
      }

      qc.invalidateQueries({ queryKey: ['pos-products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['current-shift'] });

      if (autoPrintAfterPay && settings) {
        const html = buildReceiptHtml({
          settings,
          order: {
            ...res.order,
            customer_name: activeTab.customerName,
            customer_phone: activeTab.customerPhone,
            seller_name: user?.full_name,
          },
          items: finishedTabItems.map((i) => ({
            product_sku: i.sku,
            product_name: i.name,
            qty_ordered: i.qty,
            unit_price: i.unitPrice,
            line_total: i.unitPrice * i.qty - i.discountAmount,
          })),
          width: settings.printer_receipt_width,
          qrDataUrl: vietQrImg || undefined,
        });
        await api.post(`/api/sales/orders/${res.order.id}/mark-printed`).catch(() => {});
        openPrintPreview({
          title: `In phiếu ${res.order.code}`,
          html,
          pageSize: settings.printer_receipt_width,
          defaultPdfName: `${res.order.code}.pdf`,
        });
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'FLOOR_PRICE_VIOLATION') {
        const viols = (err.details as Array<{ name: string; netUnitPrice: number; floorPrice: number }>) || [];
        setApprovalState({
          open: true,
          title: 'Yêu cầu duyệt bán dưới giá sàn',
          description: 'Một số sản phẩm sau khi phân bổ giảm giá có đơn giá thấp hơn giá sàn quy định.',
          details: viols.map((v) => ({
            label: v.name,
            value: `${formatVND(v.netUnitPrice)} < sàn ${formatVND(v.floorPrice)}`,
          })),
        });
      } else if (err instanceof ApiError && err.code === 'DEBT_LIMIT_EXCEEDED') {
        setApprovalState({ open: true, title: 'Yêu cầu duyệt vượt hạn mức công nợ', description: err.message, details: [] });
      } else {
        addToast({
          type: 'error',
          title: 'Không thể hoàn tất giao dịch',
          message: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveQuotation = useCallback(async () => {
    if (activeTab.items.length === 0) return;
    try {
      const q = await api.post<Record<string, unknown>>('/api/quotations', {
        customerId: activeTab.customerId,
        projectId: activeTab.projectId,
        priceListId: activeTab.priceListId,
        warehouseId,
        discountAmount: totals.orderDiscount,
        taxRate: activeTab.taxRate,
        shippingFee: activeTab.shippingFee,
        installFee: activeTab.installFee,
        notes: activeTab.notes,
        items: activeTab.items.map((i) => ({
          roomName: i.roomName,
          productId: i.productId,
          qty: i.qty,
          unitPrice: i.unitPrice,
          discountAmount: i.discountAmount,
        })),
      });
      addToast({ type: 'success', title: `Đã tạo báo giá ${q.code} (chưa giữ tồn kho)` });
      if (settings) {
        const html = buildQuotationA4Html({
          settings,
          quotation: { ...q, customer_name: activeTab.customerName, customer_phone: activeTab.customerPhone, created_by_name: user?.full_name },
          items: activeTab.items.map((i) => ({
            room_name: i.roomName,
            product_sku: i.sku,
            product_name: i.name,
            unit: i.unit,
            quantity: i.qty,
            unit_price: i.unitPrice,
            line_total: i.unitPrice * i.qty - i.discountAmount,
            specs_warning: i.specsWarning,
          })),
        });
        openPrintPreview({ title: `Báo giá A4 — ${q.code}`, html, pageSize: 'A4', defaultPdfName: `${q.code}.pdf` });
      }
    } catch (err) {
      addToast({ type: 'error', title: 'Lỗi tạo báo giá', message: String(err) });
    }
  }, [activeTab, warehouseId, totals.orderDiscount, addToast, settings, user?.full_name, openPrintPreview]);

  const handleSaveDraftExplicit = useCallback(async () => {
    if (activeTab.items.length === 0) return;
    await api.post('/api/pos/drafts', {
      id: activeTab.id,
      label: activeTab.label,
      customerId: activeTab.customerId,
      customerPhone: activeTab.customerPhone,
      projectId: activeTab.projectId,
      priceListId: activeTab.priceListId,
      warehouseId,
      payload: activeTab,
    });
    addToast({ type: 'success', title: `Đã lưu tạm ${activeTab.label} vào cơ sở dữ liệu` });
  }, [activeTab, warehouseId, addToast]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F3') {
        e.preventDefault();
        custSelectRef.current?.focus();
      } else if (e.key === 'F4') {
        e.preventDefault();
        priceListSelectRef.current?.focus();
      } else if (e.key === 'F6') {
        e.preventDefault();
        void handleSaveDraftExplicit();
      } else if (e.key === 'F8') {
        e.preventDefault();
        openCheckoutModal('pos_invoice', false);
      } else if (e.key === 'F9') {
        e.preventDefault();
        openCheckoutModal('pos_invoice', true);
      } else if (e.key === 'Escape') {
        setPayModalOpen(false);
        setQuickCustOpen(false);
        setDraftsModalOpen(false);
        setAccessoriesModal(null);
        setSerialModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSaveDraftExplicit, openCheckoutModal]);

  const handleOpenAccessories = useCallback(async (productId: number, productName: string) => {
    try {
      const detail = await api.get<{ accessories: Array<Record<string, unknown>> }>(`/api/products/${productId}`);
      setAccessoriesModal({ productName, list: detail.accessories || [] });
    } catch {
      // ignore
    }
  }, []);

  const handleOpenSerialPicker = useCallback(
    async (itemIdx: number, item: CartItem) => {
      try {
        const available = await api.get<Array<{ serial_number: string }>>(
          `/api/products/${item.productId}/serials/available?warehouseId=${warehouseId}`
        );
        setSerialModal({ itemIdx, item, available });
      } catch {
        setSerialModal({ itemIdx, item, available: [] });
      }
    },
    [warehouseId]
  );

  const handleCreateQuickCustomer = async () => {
    if (!newCustName.trim()) return;
    try {
      const dup = newCustPhone.trim()
        ? await api.get<{ exists: boolean }>(`/api/customers/check-phone?phone=${encodeURIComponent(newCustPhone.trim())}`)
        : { exists: false };
      if (dup.exists) {
        addToast({ type: 'warning', title: 'Cảnh báo trùng số điện thoại', message: 'Số điện thoại này đã có trong danh sách.' });
      }
      const created = await api.post<{ id: number; name: string; phone: string }>('/api/customers', {
        name: newCustName.trim(),
        phone: newCustPhone.trim(),
        customer_group: newCustGroup,
      });
      updateActiveTab((t) => ({ ...t, customerId: created.id, customerName: created.name, customerPhone: created.phone }));
      qc.invalidateQueries({ queryKey: ['customers-pos'] });
      setQuickCustOpen(false);
      setNewCustName('');
      setNewCustPhone('');
      addToast({ type: 'success', title: `Đã thêm khách hàng ${created.name}` });
    } catch (err) {
      addToast({ type: 'error', title: 'Lỗi thêm khách hàng', message: String(err) });
    }
  };

  const { data: savedDrafts = [], refetch: refetchDrafts } = useQuery({
    queryKey: ['pos-drafts-modal', draftPhoneSearch],
    queryFn: () =>
      api.get<Array<{ id: string; label: string; customer_phone: string; updated_at: string; payload_json: string }>>(
        `/api/pos/drafts${draftPhoneSearch ? `?phone=${encodeURIComponent(draftPhoneSearch)}` : ''}`
      ),
    enabled: draftsModalOpen,
  });

  const paidTotalModal = cashAmount + bankAmount + cardAmount;
  const changeAmountModal = payMode === 'pos_invoice' ? Math.max(0, paidTotalModal - totals.grandTotal) : 0;
  const remainingDebtModal = payMode === 'pos_invoice' ? Math.max(0, totals.grandTotal - paidTotalModal) : 0;

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-background">
      {/* Compact Top POS Strip */}
      <div className="h-12 bg-surface border-b border-border px-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setActivePage('dashboard')}>
            <ArrowLeft className="w-4 h-4" /> Quản lý
          </Button>
          <Select value={warehouseId} onChange={(e) => setWarehouseId(Number(e.target.value))} className="h-9 w-44 text-xs font-semibold">
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>Kho xuất: {w.name}</option>
            ))}
          </Select>
          <Button variant={currentShift ? 'secondary' : 'danger'} size="sm" onClick={() => setShiftModalOpen(true)}>
            <Clock className="w-4 h-4" />
            {currentShift ? `Ca ${String(currentShift.code)}` : 'Chưa mở ca'}
          </Button>
        </div>

        <div className="hidden lg:flex items-center gap-1.5 text-[11px] text-ink-secondary">
          {['F2 Tìm', 'F3 Khách', 'F4 Giá', 'F6 Lưu tạm', 'F8 Thu tiền', 'F9 Thu & In'].map((k) => (
            <span key={k} className="px-1.5 py-0.5 rounded bg-surface-muted border border-border font-mono">{k}</span>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setDraftsModalOpen(true);
              void refetchDrafts();
            }}
          >
            <FolderOpen className="w-4 h-4" /> Mở đơn tạm
          </Button>
          {window.smartpos && (
            <Button variant="outline" size="sm" onClick={() => window.smartpos?.openCustomerDisplay()}>
              <Monitor className="w-4 h-4" /> Màn hình khách
            </Button>
          )}
        </div>
      </div>

      {/* Modular Split 60/40 Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <PosCatalogPanel
          searchInputRef={searchInputRef}
          search={search}
          onSearchChange={setSearch}
          onSearchKeyDown={handleSearchKeyDown}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          categories={categories}
          categoryId={categoryId}
          onCategoryChange={setCategoryId}
          brands={brands}
          brandId={brandId}
          onBrandChange={setBrandId}
          colorFilter={colorFilter}
          onColorChange={setColorFilter}
          specFlushCenter={specFlushCenter}
          onSpecFlushChange={setSpecFlushCenter}
          specMountType={specMountType}
          onSpecMountChange={setSpecMountType}
          products={products}
          onAddProduct={addProductToCart}
          onGoToProducts={() => setActivePage('products')}
        />

        <PosCartPanel
          tabs={tabs}
          activeTabIdx={activeTabIdx}
          activeTab={activeTab}
          lastScannedId={lastScannedId}
          totals={totals}
          canChangePrice={hasPermission('pos.change_price')}
          custSelectRef={custSelectRef}
          priceListSelectRef={priceListSelectRef}
          customers={customersRes?.items ?? []}
          priceLists={priceLists}
          projects={projects}
          onSelectTab={setActiveTabIdx}
          onAddTab={() => {
            setTabs((prev) => [...prev, createEmptyTab(prev.length + 1)]);
            setActiveTabIdx(tabs.length);
          }}
          onCloseTab={(idx) => {
            setTabs((prev) => prev.filter((_, i) => i !== idx));
            setActiveTabIdx((cur) => Math.max(0, cur - (idx <= cur ? 1 : 0)));
          }}
          onCustomerChange={(id) => {
            const c = customersRes?.items.find((x) => x.id === id);
            const nextPl = c?.price_list_id ?? activeTab.priceListId;
            updateActiveTab((t) => ({
              ...t,
              customerId: id,
              customerName: c?.name || 'Khách lẻ',
              customerPhone: c?.phone || '',
              projectId: null,
              priceListId: nextPl,
            }));
            void refreshCartPrices(nextPl, id, null);
          }}
          onOpenQuickCustomer={() => setQuickCustOpen(true)}
          onPriceListChange={(plId) => {
            updateActiveTab((t) => ({ ...t, priceListId: plId }));
            void refreshCartPrices(plId, activeTab.customerId, activeTab.projectId);
          }}
          onProjectChange={(prId) => {
            const pr = projects.find((x) => x.id === prId);
            const nextPl = pr?.price_list_id ?? activeTab.priceListId;
            updateActiveTab((t) => ({ ...t, projectId: prId, priceListId: nextPl }));
            void refreshCartPrices(nextPl, activeTab.customerId, prId);
          }}
          onUpdateTab={updateActiveTab}
          onOpenAccessories={handleOpenAccessories}
          onOpenSerialPicker={handleOpenSerialPicker}
          onSaveDraft={handleSaveDraftExplicit}
          onSaveQuotation={handleSaveQuotation}
          onOpenCheckout={openCheckoutModal}
        />
      </div>

      {/* Checkout Modal */}
      <Modal
        open={payModalOpen}
        onClose={() => setPayModalOpen(false)}
        title={payMode === 'pos_invoice' ? 'Thanh toán hóa đơn bán hàng' : 'Xác nhận đơn đặt hàng & Nhận tiền cọc'}
        size="lg"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-primary-50 dark:bg-primary/15 border border-primary/20 flex items-center justify-between">
              <span className="text-sm font-semibold text-ink">Tổng giá trị đơn hàng</span>
              <span className="text-2xl font-bold text-primary tabular-nums">{formatVND(totals.grandTotal)}</span>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs font-semibold text-ink-secondary flex justify-between mb-1">
                  <span>Tiền mặt khách đưa (VND)</span>
                  <button type="button" onClick={() => setCashAmount(totals.grandTotal)} className="text-primary hover:underline">Đủ tiền mặt</button>
                </label>
                <Input type="number" value={cashAmount} onChange={(e) => setCashAmount(Math.max(0, toIntVND(e.target.value)))} className="h-12 text-lg font-bold tabular-nums" />
              </div>
              <div>
                <label className="text-xs font-semibold text-ink-secondary flex justify-between mb-1">
                  <span>Chuyển khoản ngân hàng / VietQR</span>
                  <button type="button" onClick={handleGenerateVietQR} className="text-primary font-bold hover:underline inline-flex items-center gap-1">
                    <QrCode className="w-3.5 h-3.5" /> Tạo mã VietQR
                  </button>
                </label>
                <Input type="number" value={bankAmount} onChange={(e) => setBankAmount(Math.max(0, toIntVND(e.target.value)))} className="h-11 text-base font-bold tabular-nums" />
                {bankAmount > 0 && (
                  <label className="flex items-center gap-2 mt-2 p-2.5 rounded-lg bg-warning-soft border border-amber-300 text-xs font-semibold text-amber-900 dark:text-amber-200 cursor-pointer">
                    <input type="checkbox" checked={bankConfirmed} onChange={(e) => setBankConfirmed(e.target.checked)} className="w-4 h-4" />
                    <span>Xác nhận thủ công ĐÃ NHẬN ĐỦ chuyển khoản {formatVND(bankAmount)}</span>
                  </label>
                )}
              </div>
              <div>
                <label className="text-xs font-semibold text-ink-secondary block mb-1">Quẹt thẻ POS (VND)</label>
                <Input type="number" value={cardAmount} onChange={(e) => setCardAmount(Math.max(0, toIntVND(e.target.value)))} className="h-10 tabular-nums" />
              </div>
              {remainingDebtModal > 0 && (
                <div className="p-3 rounded-lg bg-danger-soft border border-red-200 space-y-2">
                  <div className="flex justify-between text-sm font-bold text-danger">
                    <span>Ghi nợ khách hàng:</span>
                    <span className="tabular-nums">{formatVND(remainingDebtModal)}</span>
                  </div>
                  <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="h-9 text-xs" />
                </div>
              )}
              {changeAmountModal > 0 && (
                <div className="p-3 rounded-lg bg-success-soft flex justify-between text-sm font-bold text-success">
                  <span>Tiền thừa trả khách:</span>
                  <span className="tabular-nums">{formatVND(changeAmountModal)}</span>
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
            {vietQrImg ? (
              <div className="p-4 rounded-xl border border-border bg-white text-center space-y-2">
                <img src={vietQrImg} alt="VietQR" className="w-52 h-52 mx-auto" />
                <div className="text-xs font-bold text-slate-900">{settings?.bank_name} — {settings?.bank_account_number}</div>
                <div className="text-sm font-bold text-primary tabular-nums">{formatVND(bankAmount)}</div>
                <Button variant="outline" size="sm" onClick={() => setVietQrImg('')}>Hiện bàn phím số</Button>
              </div>
            ) : (
              <TouchNumpad value={cashAmount} onChange={setCashAmount} />
            )}
            <div className="flex gap-2 pt-2">
              <Button variant="outline" size="touch" className="flex-1" onClick={() => setPayModalOpen(false)}>Hủy (ESC)</Button>
              <Button
                variant="success"
                size="touch"
                className="flex-[1.6]"
                disabled={submitting || (bankAmount > 0 && !bankConfirmed)}
                onClick={() => void submitCheckout()}
              >
                <CheckCircle2 className="w-5 h-5" />
                {submitting ? 'Đang xử lý...' : payMode === 'pos_invoice' ? 'Hoàn tất thanh toán' : 'Chốt đơn & Giữ hàng'}
              </Button>
            </div>
          </div>
        </div>
      </Modal>

      <ManagerApprovalModal
        open={approvalState.open}
        onClose={() => setApprovalState((s) => ({ ...s, open: false }))}
        title={approvalState.title}
        description={approvalState.description}
        details={approvalState.details}
        onConfirm={(approval) => void submitCheckout(approval)}
      />

      <PosShiftModal
        open={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        warehouseId={warehouseId}
        currentShift={currentShift}
        onChanged={() => void refetchShift()}
        onToast={addToast}
      />

      {/* Serial Number Picker Modal */}
      <Modal
        open={Boolean(serialModal)}
        onClose={() => setSerialModal(null)}
        title={`Chọn số Serial — ${serialModal?.item.name || ''}`}
        subtitle={`Cần chọn ${serialModal?.item.qty || 0} số Serial để kích hoạt bảo hành điện tử.`}
        size="sm"
      >
        {serialModal && (
          <div className="space-y-3 text-xs">
            {serialModal.available.length === 0 ? (
              <div className="text-ink-secondary py-4 text-center">Kho chưa khai báo danh sách Serial sẵn có cho mã này.</div>
            ) : (
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {serialModal.available.map((s) => {
                  const selected = serialModal.item.serialNumbers.includes(s.serial_number);
                  return (
                    <label
                      key={s.serial_number}
                      className="flex items-center justify-between p-2.5 rounded-lg border border-border cursor-pointer hover:bg-surface-muted"
                    >
                      <span className="font-mono font-bold">{s.serial_number}</span>
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => {
                          const cur = serialModal.item.serialNumbers;
                          const next = selected
                            ? cur.filter((x) => x !== s.serial_number)
                            : cur.length < serialModal.item.qty
                              ? [...cur, s.serial_number]
                              : cur;
                          updateActiveTab((t) => ({
                            ...t,
                            items: t.items.map((it, i) => (i === serialModal.itemIdx ? { ...it, serialNumbers: next } : it)),
                          }));
                          setSerialModal((m) => (m ? { ...m, item: { ...m.item, serialNumbers: next } } : null));
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            )}
            <div className="flex justify-end">
              <Button variant="primary" size="sm" onClick={() => setSerialModal(null)}>Xong</Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Quick Customer / Drafts / Accessories Modals */}
      <Modal open={quickCustOpen} onClose={() => setQuickCustOpen(false)} title="Thêm nhanh khách hàng" size="sm">
        <div className="space-y-3 text-xs">
          <Input value={newCustName} onChange={(e) => setNewCustName(e.target.value)} placeholder="Tên khách hàng *" />
          <Input value={newCustPhone} onChange={(e) => setNewCustPhone(e.target.value)} placeholder="Số điện thoại" />
          <Select value={newCustGroup} onChange={(e) => setNewCustGroup(e.target.value as typeof newCustGroup)}>
            <option value="retail">Khách lẻ</option>
            <option value="plumber">Thợ lắp đặt</option>
            <option value="contractor">Nhà thầu</option>
            <option value="dealer">Đại lý</option>
            <option value="vip">Khách VIP</option>
          </Select>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setQuickCustOpen(false)}>Hủy</Button>
            <Button variant="primary" onClick={handleCreateQuickCustomer}>Lưu & Chọn</Button>
          </div>
        </div>
      </Modal>

      <Modal open={draftsModalOpen} onClose={() => setDraftsModalOpen(false)} title="Mở lại đơn hàng lưu tạm" size="md">
        <div className="space-y-3 text-xs">
          <Input value={draftPhoneSearch} onChange={(e) => setDraftPhoneSearch(e.target.value)} placeholder="Tìm theo SĐT khách..." />
          <div className="divide-y divide-border border border-border rounded-lg max-h-72 overflow-y-auto">
            {savedDrafts.map((d) => (
              <div key={d.id} className="p-3 flex items-center justify-between">
                <div>
                  <div className="font-bold">{d.label} {d.customer_phone ? `• ${d.customer_phone}` : ''}</div>
                  <div className="text-ink-secondary">{d.updated_at}</div>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    try {
                      const parsed = JSON.parse(d.payload_json) as CartTab;
                      parsed.items = (parsed.items || []).map((i) => ({ ...i, serialNumbers: i.serialNumbers || [] }));
                      setTabs((prev) => [...prev, parsed]);
                      setActiveTabIdx(tabs.length);
                      setDraftsModalOpen(false);
                    } catch {
                      // ignore
                    }
                  }}
                >
                  Mở lại
                </Button>
              </div>
            ))}
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(accessoriesModal)} onClose={() => setAccessoriesModal(null)} title={`Phụ kiện kèm — ${accessoriesModal?.productName || ''}`} size="md">
        <div className="space-y-2 text-xs">
          {(accessoriesModal?.list || []).map((acc) => (
            <div key={String(acc.id)} className="p-3 rounded-lg border border-border flex items-center justify-between">
              <div>
                <div className="font-bold">{String(acc.name)}</div>
                <div className="text-ink-secondary">{String(acc.sku)} • {String(acc.note || '')}</div>
              </div>
              <Button
                size="sm"
                onClick={() => {
                  updateActiveTab((t) => ({
                    ...t,
                    items: [
                      ...t.items,
                      {
                        productId: Number(acc.accessory_product_id),
                        sku: String(acc.sku),
                        name: String(acc.name),
                        unit: String(acc.unit || 'Cái'),
                        roomName: 'Chung',
                        qty: Number(acc.default_qty || 1),
                        unitPrice: Number(acc.retail_price),
                        floorPrice: 0,
                        discountAmount: 0,
                        availableQty: Number(acc.available_qty || 0),
                        serialNumbers: [],
                      },
                    ],
                  }));
                  addToast({ type: 'success', title: `Đã thêm ${String(acc.name)}` });
                }}
              >
                + Thêm ({String(acc.default_qty || 1)})
              </Button>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
};
