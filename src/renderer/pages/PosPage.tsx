import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Banknote,
  Barcode,
  Building,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  FileText,
  FolderOpen,
  Grid,
  LayoutList,
  Minus,
  Monitor,
  Package,
  Plus,
  Printer,
  QrCode,
  Save,
  Search,
  Sparkles,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { api, ApiError, resolveMediaUrl } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import {
  Badge,
  Button,
  Input,
  ManagerApprovalModal,
  Modal,
  Select,
  TouchNumpad,
  cn,
} from '@renderer/components/ui/Primitives';
import { buildQuotationA4Html, buildReceiptHtml, generateQrDataUrl } from '@renderer/lib/print-templates';
import { formatVND, toIntVND } from '@shared/utils/vietnamese';

interface PosProduct {
  id: number;
  sku: string;
  barcode: string | null;
  manufacturer_code: string;
  name: string;
  unit: string;
  color: string;
  dimensions: string;
  product_type: string;
  image_path: string;
  retail_price: number;
  effective_price: number;
  floor_price: number;
  available_qty: number;
  other_warehouses_available: number;
  category_name: string;
  brand_name: string;
  spec: Record<string, string | boolean>;
}

interface CartItem {
  productId: number;
  sku: string;
  name: string;
  unit: string;
  roomName: string;
  qty: number;
  unitPrice: number;
  floorPrice: number;
  discountAmount: number;
  availableQty: number;
  specsWarning?: string;
}

interface CartTab {
  id: string;
  label: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  projectId: number | null;
  priceListId: number | null;
  items: CartItem[];
  orderDiscountType: 'amount' | 'percent';
  orderDiscountValue: number;
  shippingFee: number;
  installFee: number;
  taxRate: number;
  notes: string;
}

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
  const {
    user,
    settings,
    setActivePage,
    addToast,
    openPrintPreview,
    triggerPaymentSuccess,
    hasPermission,
  } = useAppStore();

  // Multi-invoice tabs (auto-persisted to SQLite pos_draft_carts!)
  const [tabs, setTabs] = useState<CartTab[]>([createEmptyTab(1)]);
  const [activeTabIdx, setActiveTabIdx] = useState(0);
  const [lastScannedId, setLastScannedId] = useState<number | null>(null);
  const activeTab = tabs[activeTabIdx] ?? tabs[0];

  // Filters on left catalog (60%)
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [colorFilter, setColorFilter] = useState('');
  const [warehouseId, setWarehouseId] = useState<number>(1);
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Modals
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

  // Manager floor-price approval modal
  const [approvalState, setApprovalState] = useState<{
    open: boolean;
    title: string;
    description: string;
    details: Array<{ label: string; value: string }>;
  }>({ open: false, title: '', description: '', details: [] });

  // Quick add customer / draft search / accessories / shift modal
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustGroup, setNewCustGroup] = useState<'retail' | 'plumber' | 'contractor' | 'dealer' | 'vip'>('retail');
  const [draftsModalOpen, setDraftsModalOpen] = useState(false);
  const [draftPhoneSearch, setDraftPhoneSearch] = useState('');
  const [accessoriesModal, setAccessoriesModal] = useState<{ productName: string; list: Array<Record<string, unknown>> } | null>(null);
  const [shiftModalOpen, setShiftModalOpen] = useState(false);
  const [openingCash, setOpeningCash] = useState(2000000);
  const [closingCash, setClosingCash] = useState(0);
  const [closingNote, setClosingNote] = useState('');

  const searchInputRef = useRef<HTMLInputElement>(null);
  const custSelectRef = useRef<HTMLSelectElement>(null);
  const priceListSelectRef = useRef<HTMLSelectElement>(null);

  // Debounce product search
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 150);
    return () => clearTimeout(t);
  }, [search]);

  // Restore saved SQLite draft carts on startup (power-loss recovery!)
  useEffect(() => {
    api
      .get<Array<{ id: string; payload_json: string }>>('/api/pos/drafts')
      .then((rows) => {
        if (rows.length > 0) {
          const restored: CartTab[] = [];
          for (const r of rows.slice(0, 6)) {
            try {
              restored.push(JSON.parse(r.payload_json) as CartTab);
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

  // Auto-save active cart to SQLite whenever it changes
  useEffect(() => {
    if (!activeTab) return;
    const t = setTimeout(() => {
      if (activeTab.items.length > 0) {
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
      }
    }, 450);
    return () => clearTimeout(t);
  }, [activeTab, warehouseId]);

  // Queries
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

  const productParams = new URLSearchParams({
    warehouseId: String(warehouseId),
    limit: '80',
  });
  if (debouncedSearch) productParams.set('search', debouncedSearch);
  if (categoryId) productParams.set('categoryId', categoryId);
  if (brandId) productParams.set('brandId', brandId);
  if (colorFilter) productParams.set('color', colorFilter);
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

  // Totals calculation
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

  // Live Customer Display sync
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
      setTimeout(() => setLastScannedId((cur) => (cur === prod.id ? null : cur)), 800);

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
              specsWarning: prod.spec?.needs_tech_check ? String(prod.spec?.tech_check_note || 'Cần thợ kiểm tra kỹ thuật') : undefined,
            },
          ],
        };
      });
    },
    [addToast, settings?.allow_negative_stock, updateActiveTab]
  );

  // Barcode scanner instant Enter handling (never blocks rapid continuous scanning!)
  const handleSearchKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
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
  };

  // Re-price cart items when price list / customer / project changes
  const refreshCartPrices = async (nextPriceListId: number | null, nextCustomerId: number | null, nextProjectId: number | null) => {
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
  };

  const openCheckoutModal = (mode: 'pos_invoice' | 'sales_order', printAfter: boolean) => {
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
  };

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
      triggerPaymentSuccess(payMode === 'pos_invoice' ? `Thanh toán thành công (${res.order.code})` : `Đã chốt đơn & giữ hàng (${res.order.code})`);

      // Delete saved draft from SQLite & clear tab
      await api.delete(`/api/pos/drafts/${activeTab.id}`).catch(() => {});
      const finishedTabItems = activeTab.items;

      // Reset current tab or remove it if multiple tabs exist
      if (tabs.length > 1) {
        setTabs((prev) => prev.filter((_, idx) => idx !== activeTabIdx));
        setActiveTabIdx((idx) => Math.max(0, idx - 1));
      } else {
        setTabs([createEmptyTab(1)]);
      }

      qc.invalidateQueries({ queryKey: ['pos-products'] });
      qc.invalidateQueries({ queryKey: ['dashboard'] });
      qc.invalidateQueries({ queryKey: ['current-shift'] });

      // Print receipt if requested (printer failure NEVER loses the saved transaction!)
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
        setApprovalState({
          open: true,
          title: 'Yêu cầu duyệt vượt hạn mức công nợ',
          description: err.message,
          details: [],
        });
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

  // Create Quotation from POS cart (does NOT change inventory!)
  const handleSaveQuotation = async () => {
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
  };

  // Save draft explicitly (F6)
  const handleSaveDraftExplicit = async () => {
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
  };

  // POS Keyboard Shortcuts (Section 07: F2, F3, F4, F6, F8, F9, ESC)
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleOpenAccessories = async (productId: number, productName: string) => {
    try {
      const detail = await api.get<{ accessories: Array<Record<string, unknown>> }>(`/api/products/${productId}`);
      setAccessoriesModal({ productName, list: detail.accessories || [] });
    } catch {
      // ignore
    }
  };

  const handleCreateQuickCustomer = async () => {
    if (!newCustName.trim()) return;
    try {
      const dup = newCustPhone.trim()
        ? await api.get<{ exists: boolean }>(`/api/customers/check-phone?phone=${encodeURIComponent(newCustPhone.trim())}`)
        : { exists: false };
      if (dup.exists) {
        addToast({ type: 'warning', title: 'Cảnh báo trùng số điện thoại', message: 'Số điện thoại này đã có trong danh sách khách hàng.' });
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
      {/* Compact POS Action Strip */}
      <div className="h-12 bg-surface border-b border-border px-3 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => setActivePage('dashboard')}>
            <ArrowLeft className="w-4 h-4" /> Quản lý
          </Button>
          <Select
            value={warehouseId}
            onChange={(e) => setWarehouseId(Number(e.target.value))}
            className="h-9 w-44 text-xs font-semibold"
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>Kho xuất: {w.name}</option>
            ))}
          </Select>
          <Button
            variant={currentShift ? 'secondary' : 'danger'}
            size="sm"
            onClick={() => {
              if (currentShift) setClosingCash(Number(currentShift.expected_cash || 0));
              setShiftModalOpen(true);
            }}
          >
            <Clock className="w-4 h-4" />
            {currentShift ? `Ca ${String(currentShift.code)}` : 'Chưa mở ca'}
          </Button>
        </div>

        <div className="hidden lg:flex items-center gap-2 text-[11px] text-ink-secondary">
          <span className="px-1.5 py-0.5 rounded bg-surface-muted border border-border font-mono">F2 Tìm hàng</span>
          <span className="px-1.5 py-0.5 rounded bg-surface-muted border border-border font-mono">F3 Khách</span>
          <span className="px-1.5 py-0.5 rounded bg-surface-muted border border-border font-mono">F4 Bảng giá</span>
          <span className="px-1.5 py-0.5 rounded bg-surface-muted border border-border font-mono">F6 Lưu tạm</span>
          <span className="px-1.5 py-0.5 rounded bg-surface-muted border border-border font-mono">F8 Thanh toán</span>
          <span className="px-1.5 py-0.5 rounded bg-surface-muted border border-border font-mono">F9 Thanh toán & In</span>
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

      {/* Main Split Workspace: 60% Left Catalog / 40% Right Cart */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* LEFT 60%: PRODUCT SEARCH & CATALOG */}
        <section className="w-[58%] xl:w-[60%] flex flex-col border-r border-border bg-background min-h-0">
          <div className="p-3 bg-surface border-b border-border space-y-2.5 shrink-0">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Barcode className="w-5 h-5 text-primary absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  ref={searchInputRef}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={handleSearchKeyDown}
                  placeholder="Quét mã vạch USB hoặc nhập tên không dấu, mã SKU, mã hãng (F2)..."
                  className="w-full h-12 pl-11 pr-9 rounded-lg border-2 border-primary/40 bg-surface text-sm font-medium text-ink focus:border-primary focus:outline-none"
                />
                {search && (
                  <button
                    onClick={() => setSearch('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-secondary hover:text-ink"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="flex rounded-lg border border-border overflow-hidden">
                <button
                  onClick={() => setViewMode('grid')}
                  className={cn('w-11 h-12 flex items-center justify-center', viewMode === 'grid' ? 'bg-primary text-white' : 'bg-surface text-ink-secondary')}
                  title="Dạng lưới"
                >
                  <Grid className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setViewMode('list')}
                  className={cn('w-11 h-12 flex items-center justify-center', viewMode === 'list' ? 'bg-primary text-white' : 'bg-surface text-ink-secondary')}
                  title="Dạng danh sách"
                >
                  <LayoutList className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Category pills + Brand + Color filter */}
            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                onClick={() => setCategoryId('')}
                className={cn(
                  'px-3 h-8 rounded-full text-xs font-semibold shrink-0 border transition-colors',
                  !categoryId ? 'bg-primary text-white border-primary' : 'bg-surface-muted text-ink-secondary border-border hover:text-ink'
                )}
              >
                Tất cả
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setCategoryId(String(cat.id))}
                  className={cn(
                    'px-3 h-8 rounded-full text-xs font-semibold shrink-0 border transition-colors',
                    categoryId === String(cat.id)
                      ? 'bg-primary text-white border-primary'
                      : 'bg-surface-muted text-ink-secondary border-border hover:text-ink'
                  )}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            <div className="flex gap-2">
              <Select value={brandId} onChange={(e) => setBrandId(e.target.value)} className="h-9 text-xs w-44">
                <option value="">Tất cả thương hiệu</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>{b.name}</option>
                ))}
              </Select>
              <Input
                value={colorFilter}
                onChange={(e) => setColorFilter(e.target.value)}
                placeholder="Lọc màu / kích thước..."
                className="h-9 text-xs w-48"
              />
            </div>
          </div>

          {/* Product Grid / List */}
          <div className="flex-1 overflow-y-auto p-3">
            {products.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-ink-secondary gap-2">
                <Package className="w-12 h-12 opacity-40" />
                <div className="text-sm font-semibold">Không có sản phẩm phù hợp</div>
                <Button variant="outline" size="sm" onClick={() => setActivePage('products')}>
                  Thêm sản phẩm trong mục Hàng hóa
                </Button>
              </div>
            ) : viewMode === 'grid' ? (
              <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
                {products.map((p) => {
                  const out = p.available_qty <= 0 && p.product_type !== 'service';
                  const img = resolveMediaUrl(p.image_path);
                  return (
                    <button
                      key={p.id}
                      onClick={() => addProductToCart(p)}
                      className={cn(
                        'text-left bg-surface border border-border rounded-xl p-2.5 flex flex-col justify-between hover:border-primary hover:shadow-md active:scale-[0.985] transition-all min-h-[158px]',
                        out && 'opacity-65'
                      )}
                    >
                      <div>
                        <div className="flex items-start gap-2">
                          <div className="w-12 h-12 rounded-lg bg-surface-muted border border-border flex items-center justify-center overflow-hidden shrink-0">
                            {img ? (
                              <img src={img} alt={p.name} className="w-full h-full object-cover" />
                            ) : (
                              <Package className="w-5 h-5 text-ink-secondary/60" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] font-mono text-ink-secondary truncate">{p.sku}</div>
                            <div className="text-xs font-bold text-ink line-clamp-2 leading-snug mt-0.5">{p.name}</div>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1 mt-2">
                          {p.brand_name && <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-muted text-ink-secondary">{p.brand_name}</span>}
                          {p.color && <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-muted text-ink-secondary">{p.color}</span>}
                          {p.product_type === 'combo_assembled' && <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-50 text-primary font-semibold">Combo</span>}
                        </div>
                      </div>
                      <div className="pt-2 mt-2 border-t border-border flex items-end justify-between gap-1">
                        <div className="text-sm font-bold text-primary tabular-nums">{formatVND(p.effective_price)}</div>
                        <div className="text-right leading-tight">
                          <div className={cn('text-[11px] font-bold tabular-nums', out ? 'text-danger' : 'text-success')}>
                            {out ? 'Hết hàng' : `Quầy: ${p.available_qty}`}
                          </div>
                          {p.other_warehouses_available > 0 && (
                            <div className="text-[10px] text-ink-secondary tabular-nums">Kho sau: {p.other_warehouses_available}</div>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="bg-surface border border-border rounded-xl divide-y divide-border">
                {products.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => addProductToCart(p)}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-surface-muted text-left"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-ink truncate">{p.name}</div>
                      <div className="text-xs text-ink-secondary">
                        SKU: {p.sku} {p.manufacturer_code ? `• Hãng: ${p.manufacturer_code}` : ''} {p.color ? `• ${p.color}` : ''} {p.dimensions ? `• ${p.dimensions}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold text-primary tabular-nums">{formatVND(p.effective_price)}</div>
                      <div className={cn('text-xs font-semibold tabular-nums', p.available_qty > 0 ? 'text-success' : 'text-danger')}>
                        Khả dụng: {p.available_qty} {p.other_warehouses_available > 0 ? `(+${p.other_warehouses_available} kho khác)` : ''}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* RIGHT 40%: MULTI-INVOICE TABS, CART, FEES & CHECKOUT */}
        <section className="w-[42%] xl:w-[40%] flex flex-col bg-surface min-h-0">
          {/* Open Invoice Tabs */}
          <div className="flex items-center gap-1 px-2.5 pt-2 bg-surface-muted border-b border-border overflow-x-auto shrink-0">
            {tabs.map((t, idx) => (
              <div
                key={t.id}
                onClick={() => setActiveTabIdx(idx)}
                className={cn(
                  'flex items-center gap-1.5 px-3 h-9 rounded-t-lg text-xs font-bold cursor-pointer border-t border-x shrink-0',
                  idx === activeTabIdx
                    ? 'bg-surface text-primary border-border -mb-px'
                    : 'bg-transparent text-ink-secondary border-transparent hover:text-ink'
                )}
              >
                <span>{t.label}</span>
                {t.items.length > 0 && <span className="px-1.5 rounded-full bg-primary-50 text-primary text-[10px]">{t.items.length}</span>}
                {tabs.length > 1 && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setTabs((prev) => prev.filter((_, i) => i !== idx));
                      setActiveTabIdx((cur) => Math.max(0, cur - (idx <= cur ? 1 : 0)));
                    }}
                    className="hover:text-danger"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
            <button
              onClick={() => {
                setTabs((prev) => [...prev, createEmptyTab(prev.length + 1)]);
                setActiveTabIdx(tabs.length);
              }}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-primary hover:bg-primary-50 shrink-0"
              title="Mở thêm hóa đơn mới"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {/* Customer, Price List, Project selectors */}
          <div className="p-2.5 border-b border-border space-y-2 shrink-0">
            <div className="flex gap-1.5">
              <Select
                ref={custSelectRef}
                value={activeTab.customerId ?? ''}
                onChange={(e) => {
                  const id = e.target.value ? Number(e.target.value) : null;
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
                className="h-9 text-xs font-medium flex-1"
              >
                <option value="">Khách lẻ (F3)</option>
                {(customersRes?.items ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name} — {c.phone}</option>
                ))}
              </Select>
              <Button variant="outline" size="sm" onClick={() => setQuickCustOpen(true)} title="Thêm khách hàng nhanh">
                <UserPlus className="w-4 h-4" />
              </Button>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <Select
                ref={priceListSelectRef}
                value={activeTab.priceListId ?? ''}
                onChange={(e) => {
                  const plId = e.target.value ? Number(e.target.value) : null;
                  updateActiveTab((t) => ({ ...t, priceListId: plId }));
                  void refreshCartPrices(plId, activeTab.customerId, activeTab.projectId);
                }}
                className="h-9 text-xs"
              >
                <option value="">Bảng giá tự động (F4)</option>
                {priceLists.map((pl) => (
                  <option key={pl.id} value={pl.id}>{pl.name}</option>
                ))}
              </Select>
              <Select
                value={activeTab.projectId ?? ''}
                onChange={(e) => {
                  const prId = e.target.value ? Number(e.target.value) : null;
                  const pr = projects.find((x) => x.id === prId);
                  const nextPl = pr?.price_list_id ?? activeTab.priceListId;
                  updateActiveTab((t) => ({ ...t, projectId: prId, priceListId: nextPl }));
                  void refreshCartPrices(nextPl, activeTab.customerId, prId);
                }}
                className="h-9 text-xs"
              >
                <option value="">— Chọn công trình —</option>
                {projects.map((pr) => (
                  <option key={pr.id} value={pr.id}>{pr.name}</option>
                ))}
              </Select>
            </div>
          </div>

          {/* Cart Item Lines */}
          <div className="flex-1 overflow-y-auto divide-y divide-border">
            {activeTab.items.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-ink-secondary text-xs gap-1.5 p-6 text-center">
                <ClipboardList className="w-10 h-10 opacity-35" />
                <div className="font-semibold text-sm text-ink">Giỏ hàng chưa có sản phẩm</div>
                <div>Quét mã vạch hoặc chạm vào sản phẩm bên trái để thêm vào đơn</div>
              </div>
            ) : (
              activeTab.items.map((item, idx) => (
                <div
                  key={`${item.productId}-${idx}`}
                  className={cn(
                    'p-2.5 space-y-1.5 transition-colors',
                    lastScannedId === item.productId && 'animate-scan-flash'
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-ink leading-snug">{item.name}</div>
                      <div className="flex items-center gap-2 text-[11px] text-ink-secondary mt-0.5">
                        <span className="font-mono">{item.sku}</span>
                        <button
                          onClick={() => handleOpenAccessories(item.productId, item.name)}
                          className="text-primary font-semibold hover:underline inline-flex items-center gap-0.5"
                        >
                          <Sparkles className="w-3 h-3" /> Phụ kiện kèm
                        </button>
                      </div>
                      {item.specsWarning && (
                        <div className="text-[11px] text-amber-700 font-medium mt-0.5">Lưu ý lắp đặt: {item.specsWarning}</div>
                      )}
                    </div>
                    <button
                      onClick={() =>
                        updateActiveTab((t) => ({ ...t, items: t.items.filter((_, i) => i !== idx) }))
                      }
                      className="p-1.5 text-ink-secondary hover:text-danger rounded"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    {/* Touch quantity stepper */}
                    <div className="flex items-center border border-border rounded-lg overflow-hidden">
                      <button
                        onClick={() =>
                          updateActiveTab((t) => ({
                            ...t,
                            items: t.items
                              .map((x, i) => (i === idx ? { ...x, qty: x.qty - 1 } : x))
                              .filter((x) => x.qty > 0),
                          }))
                        }
                        className="w-9 h-9 flex items-center justify-center bg-surface-muted hover:bg-border text-ink"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={1}
                        value={item.qty}
                        onChange={(e) => {
                          const v = Math.max(1, Number(e.target.value) || 1);
                          updateActiveTab((t) => ({
                            ...t,
                            items: t.items.map((x, i) => (i === idx ? { ...x, qty: v } : x)),
                          }));
                        }}
                        className="w-11 h-9 text-center text-xs font-bold bg-surface tabular-nums focus:outline-none"
                      />
                      <button
                        onClick={() =>
                          updateActiveTab((t) => ({
                            ...t,
                            items: t.items.map((x, i) => (i === idx ? { ...x, qty: x.qty + 1 } : x)),
                          }))
                        }
                        className="w-9 h-9 flex items-center justify-center bg-surface-muted hover:bg-border text-ink"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {/* Editable unit price (if permitted) */}
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        disabled={!hasPermission('pos.change_price')}
                        value={item.unitPrice}
                        onChange={(e) => {
                          const p = Math.max(0, toIntVND(e.target.value));
                          updateActiveTab((t) => ({
                            ...t,
                            items: t.items.map((x, i) => (i === idx ? { ...x, unitPrice: p } : x)),
                          }));
                        }}
                        className="w-24 h-9 px-2 text-right text-xs font-semibold border border-border rounded-md bg-surface tabular-nums disabled:bg-surface-muted"
                        title="Đơn giá (VND)"
                      />
                      <div className="w-24 text-right text-xs font-bold text-ink tabular-nums">
                        {formatVND(item.unitPrice * item.qty - item.discountAmount, false)} ₫
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Order Summary: Discount, Shipping, Install Fee, Tax, Grand Total */}
          <div className="p-3 border-t border-border bg-surface-muted/60 space-y-2 shrink-0">
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="flex items-center gap-1">
                <span className="text-ink-secondary whitespace-nowrap">Giảm đơn:</span>
                <input
                  type="number"
                  min={0}
                  value={activeTab.orderDiscountValue}
                  onChange={(e) =>
                    updateActiveTab((t) => ({ ...t, orderDiscountValue: Number(e.target.value) || 0 }))
                  }
                  className="w-full h-8 px-2 text-right border border-border rounded bg-surface tabular-nums"
                />
                <button
                  onClick={() =>
                    updateActiveTab((t) => ({
                      ...t,
                      orderDiscountType: t.orderDiscountType === 'amount' ? 'percent' : 'amount',
                      orderDiscountValue: 0,
                    }))
                  }
                  className="h-8 px-2 rounded border border-border bg-surface font-bold text-primary shrink-0"
                >
                  {activeTab.orderDiscountType === 'percent' ? '%' : '₫'}
                </button>
              </div>
              <div className="flex items-center gap-1">
                <span className="text-ink-secondary whitespace-nowrap">VAT %:</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={activeTab.taxRate}
                  onChange={(e) => updateActiveTab((t) => ({ ...t, taxRate: Number(e.target.value) || 0 }))}
                  className="w-full h-8 px-2 text-right border border-border rounded bg-surface tabular-nums"
                />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-ink-secondary whitespace-nowrap">Vận chuyển:</span>
                <input
                  type="number"
                  min={0}
                  value={activeTab.shippingFee}
                  onChange={(e) => updateActiveTab((t) => ({ ...t, shippingFee: toIntVND(e.target.value) }))}
                  className="w-full h-8 px-2 text-right border border-border rounded bg-surface tabular-nums"
                />
              </div>
              <div className="flex items-center gap-1">
                <span className="text-ink-secondary whitespace-nowrap">Công lắp:</span>
                <input
                  type="number"
                  min={0}
                  value={activeTab.installFee}
                  onChange={(e) => updateActiveTab((t) => ({ ...t, installFee: toIntVND(e.target.value) }))}
                  className="w-full h-8 px-2 text-right border border-border rounded bg-surface tabular-nums"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-border">
              <div className="text-xs font-bold uppercase text-ink-secondary">Tổng thanh toán</div>
              <div className="text-2xl font-bold text-primary tabular-nums">{formatVND(totals.grandTotal)}</div>
            </div>

            {/* Action Buttons Row 1: Lưu tạm, Báo giá, Đặt hàng / Nhận cọc, Hủy */}
            <div className="grid grid-cols-4 gap-1.5">
              <Button variant="outline" size="sm" onClick={handleSaveDraftExplicit} className="h-10 text-xs">
                <Save className="w-3.5 h-3.5" /> Lưu tạm
              </Button>
              <Button variant="outline" size="sm" onClick={handleSaveQuotation} className="h-10 text-xs">
                <FileText className="w-3.5 h-3.5" /> Báo giá
              </Button>
              <Button variant="secondary" size="sm" onClick={() => openCheckoutModal('sales_order', true)} className="h-10 text-xs">
                <Wallet className="w-3.5 h-3.5" /> Đặt / Cọc
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => updateActiveTab((t) => ({ ...t, items: [], orderDiscountValue: 0, shippingFee: 0, installFee: 0 }))}
                className="h-10 text-xs text-danger hover:bg-danger-soft"
              >
                <Trash2 className="w-3.5 h-3.5" /> Hủy đơn
              </Button>
            </div>

            {/* Primary Touch Checkout Buttons (min-h-48px) */}
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="primary"
                size="touch"
                disabled={activeTab.items.length === 0}
                onClick={() => openCheckoutModal('pos_invoice', false)}
              >
                <Banknote className="w-5 h-5" /> Thanh toán (F8)
              </Button>
              <Button
                variant="success"
                size="touch"
                disabled={activeTab.items.length === 0}
                onClick={() => openCheckoutModal('pos_invoice', true)}
              >
                <Printer className="w-5 h-5" /> Thanh toán & In (F9)
              </Button>
            </div>
          </div>
        </section>
      </div>

      {/* CHECKOUT / DEPOSIT MODAL WITH TOUCH NUMPAD & OFFLINE VIETQR */}
      <Modal
        open={payModalOpen}
        onClose={() => setPayModalOpen(false)}
        title={payMode === 'pos_invoice' ? 'Thanh toán hóa đơn bán hàng' : 'Xác nhận đơn đặt hàng & Nhận tiền cọc'}
        subtitle={
          payMode === 'sales_order'
            ? 'Hệ thống sẽ giữ hàng theo đơn và theo dõi riêng tiền đặt cọc, chưa ghi nợ phần hàng chưa giao.'
            : 'Hỗ trợ thanh toán kết hợp Tiền mặt, Chuyển khoản VietQR, Thẻ hoặc Ghi nợ.'
        }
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
                  <button type="button" onClick={() => setCashAmount(totals.grandTotal)} className="text-primary hover:underline">
                    Đủ tiền mặt
                  </button>
                </label>
                <Input
                  type="number"
                  value={cashAmount}
                  onChange={(e) => setCashAmount(Math.max(0, toIntVND(e.target.value)))}
                  className="h-12 text-lg font-bold tabular-nums"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-ink-secondary flex justify-between mb-1">
                  <span>Chuyển khoản ngân hàng / VietQR</span>
                  <button type="button" onClick={handleGenerateVietQR} className="text-primary font-bold hover:underline inline-flex items-center gap-1">
                    <QrCode className="w-3.5 h-3.5" /> Tạo mã VietQR
                  </button>
                </label>
                <Input
                  type="number"
                  value={bankAmount}
                  onChange={(e) => setBankAmount(Math.max(0, toIntVND(e.target.value)))}
                  className="h-11 text-base font-bold tabular-nums"
                />
                {bankAmount > 0 && (
                  <label className="flex items-center gap-2 mt-2 p-2.5 rounded-lg bg-warning-soft border border-amber-300 text-xs font-semibold text-amber-900 dark:text-amber-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bankConfirmed}
                      onChange={(e) => setBankConfirmed(e.target.checked)}
                      className="w-4 h-4"
                    />
                    <span>Tôi đã kiểm tra sao kê/thông báo ngân hàng và xác nhận ĐÃ NHẬN ĐỦ {formatVND(bankAmount)}</span>
                  </label>
                )}
              </div>

              <div>
                <label className="text-xs font-semibold text-ink-secondary block mb-1">Quẹt thẻ POS (VND)</label>
                <Input
                  type="number"
                  value={cardAmount}
                  onChange={(e) => setCardAmount(Math.max(0, toIntVND(e.target.value)))}
                  className="h-10 tabular-nums"
                />
              </div>

              {remainingDebtModal > 0 && (
                <div className="p-3 rounded-lg bg-danger-soft border border-red-200 space-y-2">
                  <div className="flex justify-between text-sm font-bold text-danger">
                    <span>Ghi nợ khách hàng:</span>
                    <span className="tabular-nums">{formatVND(remainingDebtModal)}</span>
                  </div>
                  <div>
                    <label className="text-xs text-ink-secondary block mb-1">Ngày hẹn thanh toán</label>
                    <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="h-9 text-xs" />
                  </div>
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
                <div className="text-xs text-slate-600">{settings?.bank_account_name}</div>
                <div className="text-sm font-bold text-primary tabular-nums">{formatVND(bankAmount)}</div>
                <Button variant="outline" size="sm" onClick={() => setVietQrImg('')}>Hiện bàn phím số</Button>
              </div>
            ) : (
              <div>
                <div className="text-xs font-semibold text-ink-secondary mb-2">Bàn phím số cảm ứng (Nhập tiền mặt)</div>
                <TouchNumpad value={cashAmount} onChange={setCashAmount} />
              </div>
            )}

            <div className="flex gap-2 pt-2">
              <Button variant="outline" size="touch" className="flex-1" onClick={() => setPayModalOpen(false)}>
                Hủy (ESC)
              </Button>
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

      {/* MANAGER FLOOR PRICE / DEBT LIMIT APPROVAL MODAL */}
      <ManagerApprovalModal
        open={approvalState.open}
        onClose={() => setApprovalState((s) => ({ ...s, open: false }))}
        title={approvalState.title}
        description={approvalState.description}
        details={approvalState.details}
        onConfirm={(approval) => void submitCheckout(approval)}
      />

      {/* QUICK ADD CUSTOMER MODAL */}
      <Modal open={quickCustOpen} onClose={() => setQuickCustOpen(false)} title="Thêm nhanh khách hàng" size="sm">
        <div className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-ink-secondary block mb-1">Tên khách hàng *</label>
            <Input value={newCustName} onChange={(e) => setNewCustName(e.target.value)} placeholder="Anh / Chị..." />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary block mb-1">Số điện thoại</label>
            <Input value={newCustPhone} onChange={(e) => setNewCustPhone(e.target.value)} placeholder="09xx xxx xxx" />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary block mb-1">Nhóm khách hàng</label>
            <Select value={newCustGroup} onChange={(e) => setNewCustGroup(e.target.value as typeof newCustGroup)}>
              <option value="retail">Khách lẻ</option>
              <option value="plumber">Thợ lắp đặt</option>
              <option value="contractor">Nhà thầu</option>
              <option value="dealer">Đại lý</option>
              <option value="vip">Khách VIP</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setQuickCustOpen(false)}>Hủy</Button>
            <Button variant="primary" onClick={handleCreateQuickCustomer}>Lưu & Chọn khách</Button>
          </div>
        </div>
      </Modal>

      {/* SAVED DRAFTS RECOVERY MODAL (SEARCH BY PHONE) */}
      <Modal open={draftsModalOpen} onClose={() => setDraftsModalOpen(false)} title="Mở lại đơn hàng lưu tạm" subtitle="Tự động lưu trong SQLite — khôi phục ngay sau mất điện" size="md">
        <div className="space-y-3">
          <Input
            value={draftPhoneSearch}
            onChange={(e) => setDraftPhoneSearch(e.target.value)}
            placeholder="Tìm theo số điện thoại khách hàng..."
          />
          <div className="divide-y divide-border border border-border rounded-lg max-h-80 overflow-y-auto">
            {savedDrafts.length === 0 ? (
              <div className="p-6 text-center text-xs text-ink-secondary">Không có giỏ hàng lưu tạm nào.</div>
            ) : (
              savedDrafts.map((d) => (
                <div key={d.id} className="p-3 flex items-center justify-between gap-2 hover:bg-surface-muted">
                  <div>
                    <div className="text-sm font-bold text-ink">{d.label} {d.customer_phone ? `• ${d.customer_phone}` : ''}</div>
                    <div className="text-xs text-ink-secondary">Cập nhật: {d.updated_at}</div>
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        try {
                          const parsed = JSON.parse(d.payload_json) as CartTab;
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
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.delete(`/api/pos/drafts/${d.id}`);
                        void refetchDrafts();
                      }}
                    >
                      Xóa
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      {/* COMPATIBLE ACCESSORIES POPUP */}
      <Modal
        open={Boolean(accessoriesModal)}
        onClose={() => setAccessoriesModal(null)}
        title={`Phụ kiện đi kèm & tương thích — ${accessoriesModal?.productName || ''}`}
        size="md"
      >
        {accessoriesModal && accessoriesModal.list.length === 0 ? (
          <div className="text-center py-6 text-sm text-ink-secondary">Sản phẩm này chưa khai báo phụ kiện gợi ý (xi phông, dây cấp, van khóa...).</div>
        ) : (
          <div className="space-y-2">
            {accessoriesModal?.list.map((acc) => (
              <div key={String(acc.id)} className="p-3 rounded-lg border border-border flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-ink">{String(acc.name)}</div>
                  <div className="text-xs text-ink-secondary">
                    SKU: {String(acc.sku)} • {acc.relation_type === 'included' ? 'Đi kèm trong hộp' : 'Bán thêm đề xuất'} • {String(acc.note || '')}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-primary tabular-nums">{formatVND(Number(acc.retail_price))}</span>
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
                          },
                        ],
                      }));
                      addToast({ type: 'success', title: `Đã thêm phụ kiện ${String(acc.name)}` });
                    }}
                  >
                    + Thêm ({String(acc.default_qty || 1)})
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {/* SHIFT OPEN / CLOSE MODAL */}
      <Modal
        open={shiftModalOpen}
        onClose={() => setShiftModalOpen(false)}
        title={currentShift ? `Đóng ca & Bàn giao — ${String(currentShift.code)}` : 'Mở ca bán hàng mới'}
        size="sm"
      >
        {!currentShift ? (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-ink-secondary block mb-1">Tiền mặt đầu ca trong ngăn kéo (VND)</label>
              <Input type="number" value={openingCash} onChange={(e) => setOpeningCash(toIntVND(e.target.value))} className="h-11 text-base font-bold tabular-nums" />
            </div>
            <Button
              variant="primary"
              size="touch"
              className="w-full"
              onClick={async () => {
                await api.post('/api/shifts/open', { warehouseId, openingCash });
                await refetchShift();
                setShiftModalOpen(false);
                addToast({ type: 'success', title: 'Đã mở ca bán hàng thành công' });
              }}
            >
              Xác nhận mở ca
            </Button>
          </div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="p-3.5 rounded-xl bg-surface-muted border border-border space-y-1.5">
              <div className="flex justify-between"><span>Đầu ca:</span><strong className="tabular-nums">{formatVND(Number(currentShift.opening_cash))}</strong></div>
              <div className="flex justify-between"><span>Thu tiền mặt:</span><strong className="text-success tabular-nums">+{formatVND(Number(currentShift.cash_in_total))}</strong></div>
              <div className="flex justify-between"><span>Chi tiền mặt:</span><strong className="text-danger tabular-nums">-{formatVND(Number(currentShift.cash_out_total))}</strong></div>
              <div className="flex justify-between"><span>Nộp quỹ két sắt:</span><strong className="tabular-nums">-{formatVND(Number(currentShift.cash_safe_drop))}</strong></div>
              <div className="flex justify-between pt-2 border-t border-border text-sm"><span>Tiền mặt dự kiến:</span><strong className="text-primary tabular-nums">{formatVND(Number(currentShift.expected_cash))}</strong></div>
              <div className="flex justify-between pt-1"><span>Chuyển khoản trong ca (đối soát riêng):</span><strong className="tabular-nums">{formatVND(Number(currentShift.bank_total))}</strong></div>
            </div>
            <div>
              <label className="text-xs font-semibold text-ink-secondary block mb-1">Tiền mặt kiểm đếm thực tế (VND)</label>
              <Input type="number" value={closingCash} onChange={(e) => setClosingCash(toIntVND(e.target.value))} className="h-11 text-base font-bold tabular-nums" />
            </div>
            <div className="flex justify-between text-xs font-bold">
              <span>Chênh lệch:</span>
              <span className={cn('tabular-nums', closingCash - Number(currentShift.expected_cash) === 0 ? 'text-success' : 'text-danger')}>
                {formatVND(closingCash - Number(currentShift.expected_cash))}
              </span>
            </div>
            <div>
              <label className="text-xs font-semibold text-ink-secondary block mb-1">Giải trình chênh lệch / Ghi chú bàn giao</label>
              <Input value={closingNote} onChange={(e) => setClosingNote(e.target.value)} placeholder="Ghi chú bàn giao ca..." />
            </div>
            <Button
              variant="danger"
              size="touch"
              className="w-full"
              onClick={async () => {
                const res = await api.post<{ backupFile: string | null }>(`/api/shifts/${currentShift.id}/close`, {
                  actualCash: closingCash,
                  varianceNote: closingNote,
                });
                await refetchShift();
                setShiftModalOpen(false);
                addToast({
                  type: 'success',
                  title: 'Đã chốt & khóa ca thành công',
                  message: res.backupFile ? `Đã tự động sao lưu: ${res.backupFile}` : undefined,
                });
              }}
            >
              Chốt ca & Tự động sao lưu
            </Button>
          </div>
        )}
      </Modal>
    </div>
  );
};
