// Shared by every tab of Productos, so the list, the editor and the stock views
// all agree on what a product is.
import type { StockKind, StockOrigin } from '@/components/inventory/OriginBadge';

export interface Product {
  id: number; name: string; description: string; price: number; currency: string;
  cost: number | null; sku: string | null; category: string; active: number;
  stock: number | null; track_stock: number; image_path: string | null;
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

export interface LowStockRow { id: number; name: string; stock: number }

export const money = (n: number) => `S/ ${n.toLocaleString('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const when = (epoch: number) => new Date(epoch * 1000).toLocaleString('es-PE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

// Stock badges. The real threshold is the inventory_low_stock_threshold setting,
// which the page fetches with the inventory summary; 3 matches the engine default
// and only stands in for the first paint, before that arrives.
export const isOutOfStock = (p: Product) => p.track_stock === 1 && (p.stock ?? 0) <= 0;
export const isLowStock = (p: Product, threshold = 3) =>
  p.track_stock === 1 && (p.stock ?? 0) > 0 && (p.stock ?? 0) <= threshold;
