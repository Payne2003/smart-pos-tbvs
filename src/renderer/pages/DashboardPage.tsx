import React, { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as echarts from 'echarts/core';
import type { EChartsOption } from 'echarts';
import { BarChart, LineChart, PieChart } from 'echarts/charts';
import { GridComponent, LegendComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import {
  AlertTriangle,
  ArrowUpRight,
  Banknote,
  Building2,
  CreditCard,
  Landmark,
  Package,
  ShoppingBag,
  TrendingUp,
  Truck,
  Users,
} from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Card, Input, cn } from '@renderer/components/ui/Primitives';
import { formatNumberVN, formatVND } from '@shared/utils/vietnamese';
import type { NavPageId } from '@shared/constants/domain';

interface DashboardData {
  range: { start: string; end: string; prevStart: string; prevEnd: string };
  kpis: {
    revenue: number;
    prevRevenue: number;
    grossProfit: number | null;
    prevGrossProfit: number | null;
    orderCount: number;
    cashAtCounter: number;
    bankTransferTotal: number;
    inventoryValue: number | null;
    inventoryUnits: number;
    customerDebt: number;
    supplierDebt: number;
    lowStockCount: number;
    pendingDeliveryOrders: number;
    overdueWarranties: number;
    todayInstalls: number;
  };
  charts: {
    revenueByDay: Array<{ day: string; revenue: number; profit: number; orders: number }>;
    prevRevenueByDay: Array<{ day: string; revenue: number }>;
    profitByMonth: Array<{ month: string; revenue: number; profit: number }>;
    topProducts: Array<{ sku: string; name: string; qty_sold: number; revenue: number }>;
    revenueByBrand: Array<{ brand_name: string; revenue: number; qty_sold: number }>;
    revenueByStaff: Array<{ staff_name: string; order_count: number; revenue: number }>;
    paymentMix: Array<{ name: string; value: number }>;
    agingBuckets: Array<{ bucket: string; sku_count: number; capital_tied: number }>;
  };
}

echarts.use([BarChart, LineChart, PieChart, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer]);

const EChartBox: React.FC<{ option: EChartsOption; height?: number }> = ({ option, height = 270 }) => {
  const ref = useRef<HTMLDivElement>(null);
  const instRef = useRef<echarts.ECharts | null>(null);
  const reducedMotion = useAppStore((s) => s.settings?.reduced_motion);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    instRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
    };
  }, []);

  useEffect(() => {
    instRef.current?.setOption({ animation: !reducedMotion, ...option }, true);
  }, [option, reducedMotion]);

  return <div ref={ref} style={{ width: '100%', height }} />;
};

const PRESETS = [
  { id: 'today', label: 'Hôm nay' },
  { id: 'yesterday', label: 'Hôm qua' },
  { id: 'week', label: '7 ngày' },
  { id: 'month', label: 'Tháng này' },
  { id: 'quarter', label: 'Quý này' },
  { id: 'year', label: 'Năm nay' },
  { id: 'custom', label: 'Tùy chọn' },
];

export const DashboardPage: React.FC = () => {
  const { setActivePage, settings } = useAppStore();
  const isDark = settings?.theme_mode === 'dark';
  const axisColor = isDark ? '#94A3B8' : '#64748B';
  const gridColor = isDark ? '#24334E' : '#E2E8F0';

  const [preset, setPreset] = useState('month');
  const [fromDate, setFromDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));

  const queryUrl =
    preset === 'custom'
      ? `/api/dashboard?preset=custom&fromDate=${fromDate}&toDate=${toDate}`
      : `/api/dashboard?preset=${preset}`;

  const { data, isLoading } = useQuery({
    queryKey: ['dashboard', preset, fromDate, toDate],
    queryFn: () => api.get<DashboardData>(queryUrl),
    refetchInterval: 30000,
  });

  const k = data?.kpis;
  const c = data?.charts;

  const pctChange = (cur: number, prev: number) => {
    if (prev <= 0) return cur > 0 ? '+100%' : '0%';
    const diff = ((cur - prev) / prev) * 100;
    return `${diff >= 0 ? '+' : ''}${diff.toFixed(1)}%`;
  };

  const kpiCards: Array<{
    title: string;
    value: string;
    sub: string;
    icon: React.ComponentType<{ className?: string }>;
    tone: string;
    target: NavPageId;
  }> = [
    {
      title: 'Doanh thu kỳ chọn',
      value: formatVND(k?.revenue ?? 0),
      sub: `So kỳ trước: ${pctChange(k?.revenue ?? 0, k?.prevRevenue ?? 0)}`,
      icon: TrendingUp,
      tone: 'text-primary bg-primary-50 dark:bg-primary/20',
      target: 'invoices',
    },
    {
      title: 'Lợi nhuận gộp',
      value: k?.grossProfit !== null && k?.grossProfit !== undefined ? formatVND(k.grossProfit) : 'Đã ẩn theo quyền',
      sub:
        k?.grossProfit !== null && k?.grossProfit !== undefined
          ? `So kỳ trước: ${pctChange(k.grossProfit, k.prevGrossProfit ?? 0)}`
          : 'Chỉ chủ/kế toán xem được',
      icon: ArrowUpRight,
      tone: 'text-success bg-success-soft',
      target: 'reports',
    },
    {
      title: 'Số đơn hàng',
      value: formatNumberVN(k?.orderCount ?? 0),
      sub: 'Hóa đơn & đơn đặt hàng hiệu lực',
      icon: ShoppingBag,
      tone: 'text-primary bg-primary-50 dark:bg-primary/20',
      target: 'orders',
    },
    {
      title: 'Tiền mặt tại quầy',
      value: formatVND(k?.cashAtCounter ?? 0),
      sub: 'Số dư quỹ tiền mặt thực tế',
      icon: Banknote,
      tone: 'text-success bg-success-soft',
      target: 'cashbook',
    },
    {
      title: 'Tiền chuyển khoản',
      value: formatVND(k?.bankTransferTotal ?? 0),
      sub: 'Tổng thu ngân hàng / VietQR trong kỳ',
      icon: Landmark,
      tone: 'text-primary bg-primary-50 dark:bg-primary/20',
      target: 'cashbook',
    },
    {
      title: 'Giá trị tồn kho',
      value: k?.inventoryValue !== null && k?.inventoryValue !== undefined ? formatVND(k.inventoryValue) : 'Đã ẩn theo quyền',
      sub: `${formatNumberVN(k?.inventoryUnits ?? 0)} sản phẩm đạt chuẩn`,
      icon: Package,
      tone: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-900/30',
      target: 'inventory',
    },
    {
      title: 'Khách hàng đang nợ',
      value: formatVND(k?.customerDebt ?? 0),
      sub: 'Công nợ phải thu (tách riêng tiền cọc)',
      icon: Users,
      tone: 'text-danger bg-danger-soft',
      target: 'debt',
    },
    {
      title: 'Nợ nhà cung cấp',
      value: formatVND(k?.supplierDebt ?? 0),
      sub: 'Công nợ phải trả NCC',
      icon: Building2,
      tone: 'text-amber-700 bg-warning-soft',
      target: 'debt',
    },
    {
      title: 'Sản phẩm sắp hết',
      value: formatNumberVN(k?.lowStockCount ?? 0),
      sub: 'Mã hàng dưới định mức tối thiểu',
      icon: AlertTriangle,
      tone: 'text-amber-700 bg-warning-soft',
      target: 'inventory',
    },
    {
      title: 'Đơn hàng chưa giao',
      value: formatNumberVN(k?.pendingDeliveryOrders ?? 0),
      sub: `Lắp hôm nay: ${k?.todayInstalls ?? 0} • BH trễ: ${k?.overdueWarranties ?? 0}`,
      icon: Truck,
      tone: 'text-primary bg-primary-50 dark:bg-primary/20',
      target: 'deliveries',
    },
  ];

  // Chart options (all live SQLite data)
  const revenueCompareOption: EChartsOption = {
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0, textStyle: { color: axisColor } },
    grid: { top: 20, left: 65, right: 20, bottom: 42 },
    xAxis: {
      type: 'category',
      data: (c?.revenueByDay || []).map((d) => d.day.slice(5)),
      axisLabel: { color: axisColor },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: axisColor, formatter: (v: number) => `${Math.round(v / 1_000_000)}tr` },
      splitLine: { lineStyle: { color: gridColor } },
    },
    series: [
      {
        name: 'Kỳ hiện tại',
        type: 'line',
        smooth: true,
        data: (c?.revenueByDay || []).map((d) => d.revenue),
        itemStyle: { color: '#0866E8' },
        areaStyle: { color: 'rgba(8, 102, 232, 0.12)' },
      },
      {
        name: 'Kỳ trước',
        type: 'line',
        smooth: true,
        lineStyle: { type: 'dashed' },
        data: (c?.prevRevenueByDay || []).map((d) => d.revenue),
        itemStyle: { color: '#94A3B8' },
      },
    ],
  };

  const monthlyProfitOption: EChartsOption = {
    tooltip: { trigger: 'axis' },
    legend: { bottom: 0, textStyle: { color: axisColor } },
    grid: { top: 20, left: 65, right: 20, bottom: 42 },
    xAxis: {
      type: 'category',
      data: (c?.profitByMonth || []).map((m) => m.month),
      axisLabel: { color: axisColor },
    },
    yAxis: {
      type: 'value',
      axisLabel: { color: axisColor, formatter: (v: number) => `${Math.round(v / 1_000_000)}tr` },
      splitLine: { lineStyle: { color: gridColor } },
    },
    series: [
      { name: 'Doanh thu', type: 'bar', data: (c?.profitByMonth || []).map((m) => m.revenue), itemStyle: { color: '#0866E8', borderRadius: [6, 6, 0, 0] } },
      { name: 'Lợi nhuận gộp', type: 'bar', data: (c?.profitByMonth || []).map((m) => m.profit), itemStyle: { color: '#16A34A', borderRadius: [6, 6, 0, 0] } },
    ],
  };

  const topProductsOption: EChartsOption = {
    tooltip: { trigger: 'axis' },
    grid: { top: 10, left: 130, right: 24, bottom: 24 },
    xAxis: { type: 'value', axisLabel: { color: axisColor, formatter: (v: number) => `${Math.round(v / 1_000_000)}tr` }, splitLine: { lineStyle: { color: gridColor } } },
    yAxis: {
      type: 'category',
      inverse: true,
      data: (c?.topProducts || []).slice(0, 7).map((p) => (p.name.length > 22 ? `${p.name.slice(0, 22)}…` : p.name)),
      axisLabel: { color: axisColor, fontSize: 11 },
    },
    series: [{ type: 'bar', data: (c?.topProducts || []).slice(0, 7).map((p) => p.revenue), itemStyle: { color: '#0866E8', borderRadius: [0, 6, 6, 0] } }],
  };

  const brandOption: EChartsOption = {
    tooltip: { trigger: 'item', formatter: '{b}: {c} ₫ ({d}%)' },
    series: [
      {
        type: 'pie',
        radius: ['44%', '74%'],
        data: (c?.revenueByBrand || []).map((b) => ({ name: b.brand_name, value: b.revenue })),
        label: { color: axisColor, fontSize: 11 },
      },
    ],
  };

  const staffOption: EChartsOption = {
    tooltip: { trigger: 'axis' },
    grid: { top: 14, left: 110, right: 24, bottom: 24 },
    xAxis: { type: 'value', axisLabel: { color: axisColor, formatter: (v: number) => `${Math.round(v / 1_000_000)}tr` }, splitLine: { lineStyle: { color: gridColor } } },
    yAxis: { type: 'category', data: (c?.revenueByStaff || []).map((s) => s.staff_name), axisLabel: { color: axisColor, fontSize: 11 } },
    series: [{ type: 'bar', data: (c?.revenueByStaff || []).map((s) => s.revenue), itemStyle: { color: '#0849B5', borderRadius: [0, 6, 6, 0] } }],
  };

  const paymentMixOption: EChartsOption = {
    tooltip: { trigger: 'item', formatter: '{b}: {c} ₫ ({d}%)' },
    legend: { bottom: 0, textStyle: { color: axisColor } },
    series: [
      {
        type: 'pie',
        radius: ['45%', '72%'],
        color: ['#16A34A', '#0866E8', '#F59E0B'],
        data: (c?.paymentMix || []).filter((p) => p.value > 0),
        label: { color: axisColor, fontSize: 11 },
      },
    ],
  };

  const agingOption: EChartsOption = {
    tooltip: { trigger: 'axis' },
    grid: { top: 16, left: 65, right: 20, bottom: 32 },
    xAxis: { type: 'category', data: (c?.agingBuckets || []).map((a) => a.bucket), axisLabel: { color: axisColor, fontSize: 11 } },
    yAxis: { type: 'value', axisLabel: { color: axisColor, formatter: (v: number) => `${Math.round(v / 1_000_000)}tr` }, splitLine: { lineStyle: { color: gridColor } } },
    series: [
      {
        name: 'Vốn tồn kho',
        type: 'bar',
        data: (c?.agingBuckets || []).map((a) => a.capital_tied),
        itemStyle: { color: '#F59E0B', borderRadius: [6, 6, 0, 0] },
      },
    ],
  };

  return (
    <div className="p-5 space-y-5 max-w-[1680px] mx-auto">
      {/* Header & Date Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Tổng quan kinh doanh</h1>
          <p className="text-xs text-ink-secondary">
            Số liệu thời gian thực từ cơ sở dữ liệu nội bộ • Nhấn vào từng thẻ chỉ số để xem chứng từ chi tiết
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex bg-surface border border-border rounded-lg p-1 gap-0.5">
            {PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => setPreset(p.id)}
                className={cn(
                  'px-3 py-1.5 rounded-md text-xs font-semibold transition-colors',
                  preset === p.id ? 'bg-primary text-white' : 'text-ink-secondary hover:text-ink'
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <div className="flex items-center gap-1.5">
              <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 w-36 text-xs" />
              <span className="text-xs text-ink-secondary">→</span>
              <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 w-36 text-xs" />
            </div>
          )}
        </div>
      </div>

      {/* 10 Clickable KPI Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        {kpiCards.map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.title}
              onClick={() => setActivePage(card.target)}
              className="text-left bg-surface border border-border rounded-xl p-4 shadow-card hover:border-primary/50 hover:shadow-md transition-all group"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs font-semibold text-ink-secondary">{card.title}</span>
                <div className={cn('w-8 h-8 rounded-lg flex items-center justify-center shrink-0', card.tone)}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <div className="text-lg font-bold text-ink mt-2 tabular-nums truncate">
                {isLoading ? '—' : card.value}
              </div>
              <div className="text-[11px] text-ink-secondary mt-1 truncate">{card.sub}</div>
            </button>
          );
        })}
      </div>

      {/* 8 Enterprise ECharts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4">
          <div className="text-sm font-bold text-ink mb-2">Doanh thu theo thời gian & So sánh kỳ trước</div>
          <EChartBox option={revenueCompareOption} />
        </Card>
        <Card className="p-4">
          <div className="text-sm font-bold text-ink mb-2">Doanh thu & Lợi nhuận gộp theo tháng</div>
          <EChartBox option={monthlyProfitOption} />
        </Card>
        <Card className="p-4">
          <div className="text-sm font-bold text-ink mb-2">Top sản phẩm bán chạy</div>
          <EChartBox option={topProductsOption} />
        </Card>
        <Card className="p-4">
          <div className="text-sm font-bold text-ink mb-2">Doanh thu theo thương hiệu</div>
          <EChartBox option={brandOption} />
        </Card>
        <Card className="p-4">
          <div className="text-sm font-bold text-ink mb-2">Doanh thu theo nhân viên</div>
          <EChartBox option={staffOption} />
        </Card>
        <Card className="p-4">
          <div className="text-sm font-bold text-ink mb-2">Tỷ lệ phương thức thanh toán</div>
          <EChartBox option={paymentMixOption} />
        </Card>
        <Card className="p-4 lg:col-span-2">
          <div className="flex items-center justify-between mb-2">
            <div className="text-sm font-bold text-ink">Hàng tồn kho lâu ngày & Vốn bị giữ (30 / 60 / 90 ngày)</div>
            <button onClick={() => setActivePage('reports')} className="text-xs font-semibold text-primary hover:underline">
              Xem báo cáo tồn lâu chi tiết →
            </button>
          </div>
          <EChartBox option={agingOption} height={240} />
        </Card>
      </div>
    </div>
  );
};
