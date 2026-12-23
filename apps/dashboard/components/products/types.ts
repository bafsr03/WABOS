// Shared by every tab of Productos, so the list, the editor and the stock views
// all agree on what a product is.
import type { StockKind, StockOrigin } from '@/components/inventory/OriginBadge';

export interface OptionGroup { name: string; required: boolean; max: number; choices: { name: string; price: number }[] }

export interface Product {
  id: number; name: string; description: string; price: number; currency: string;
  cost: number | null; sku: string | null; category: string; active: number;
  stock: number | null; track_stock: number; image_path: string | null;
  carta_visible: boolean; carta_options: OptionGroup[];   // carta digital (Pro)
  min_stock?: number | null;   // own stock mínimo; null = the business threshold
}

export interface InventorySummaryData {
  tracked: number; untracked: number; units: number; lowStock: number; outOfStock: number;
  stockValue: number; retailValue: number; threshold: number; linelessSales30d: number;
}

export interface Movement {
  id: number; product_id: number | null; product_name: string; kind: StockKind; origin: StockOrigin;
  qty_delta: number; stock_after: number | null; note: string; moved_at: number;
}

export interface Entry {
  id: number; supplier: string; note: string; status: 'draft' | 'applied' | 'void';
  total: number; post_expense: number; item_count: number; received_at: number;
}

export interface LowStockRow { id: number; name: string; stock: number; min?: number }

// /api/inventory/restock — one row per product with inventory.
export type RestockStatus = 'out' | 'low' | 'soon' | 'ok';
export interface RestockItem {
  id: number; name: string; sku: string | null; category: string; image_path: string | null;
  price: number; cost: number | null; stock: number; min_stock: number | null; min: number;
  sold_window: number; window_days: number; perDay: number; daysLeft: number | null;
  status: RestockStatus; suggestedQty: number;
  last_supplier: string | null; last_cost: number | null; last_qty: number | null; last_received_at: number | null;
  out_since: number | null;
}
export interface RestockData { threshold: number; coverDays: number; items: RestockItem[] }

// /api/inventory/kardex/:id — valued with weighted average cost.
export interface KLine { qty: number; unitCost: number; total: number }
export interface KardexRow {
  id: number | null; moved_at: number; day: string; time: string;
  kind: StockKind | 'opening'; origin: StockOrigin | 'system'; ref_type: string; ref_id: number | null;
  detail: string; note: string; in: KLine | null; out: KLine | null; balance: KLine; drift: number;
}
export interface KardexData {
  product: { id: number; name: string; sku: string | null; category: string; image_path: string | null; price: number; cost: number | null; stock: number | null; track_stock: number; min_stock: number | null };
  method: 'promedio'; from: string | null; to: string | null; today: string;
  opening: KLine; rows: KardexRow[]; closing: KLine;
  totals: { inQty: number; inTotal: number; outQty: number; outTotal: number };
  shelfStock: number | null; mismatch: number;
}

// What the recepción editor opens with when it comes from "Reponer".
export interface EntryDraft { supplier: string; lines: { productId: number; name: string; qty: number; unitCost: number | null }[] }

export const money = (n: number) => `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const when = (epoch: number) => new Date(epoch * 1000).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

// Stock badges. The real threshold is the inventory_low_stock_threshold setting,
// which the page fetches with the inventory summary; 3 matches the engine default
// and only stands in for the first paint, before that arrives.
export const isOutOfStock = (p: Product) => p.track_stock === 1 && (p.stock ?? 0) <= 0;
export const isLowStock = (p: Product, threshold = 3) =>
  p.track_stock === 1 && (p.stock ?? 0) > 0 && (p.stock ?? 0) <= (p.min_stock ?? threshold);

// 2 · 1.5 · 0.25 — units never show ".00".
export const qtyFmt = (q: number) => (Number.isInteger(q) ? String(q) : q.toLocaleString('es-PE', { maximumFractionDigits: 3 }));
// "~3/día", "~1/sem" — a pace a shopkeeper can picture.
export const paceFmt = (perDay: number) =>
  perDay <= 0 ? 'Sin ventas recientes'
    : perDay >= 1 ? `Vende ~${perDay >= 10 ? Math.round(perDay) : perDay.toFixed(1).replace(/\.0$/, '')}/día`
    : `Vende ~${Math.max(1, Math.round(perDay * 7))}/semana`;
export const daysFmt = (d: number | null) =>
  d == null ? null : d < 1 ? 'se acaba hoy' : `alcanza ~${Math.round(d)} día${Math.round(d) === 1 ? '' : 's'}`;
export const shortDate = (epoch: number) =>
  new Date(epoch * 1000).toLocaleDateString('es-PE', { day: 'numeric', month: 'short' }).replace(/\./g, '');
