// Shapes the engine's register returns, shared by every screen that shows money
// so they can't drift apart. The names mean exactly one thing each:
//   gross / revenue  — what the customer paid
//   net              — gross minus card/processor fees
//   netProfit        — netSales minus COGS minus expenses (merchandise purchases
//                      excluded; those soles are already counted as COGS)
// Days are bucketed server-side in the business timezone, never the device's.

export interface DaySummary {
  day: string;
  count: number;
  gross: number;
  net: number;
  fees: number;
  cost: number;
  margin: number;
  byMethod: { method: string; total: number; net: number; count: number }[];
  byChannel: { channel: string; total: number; net: number; count: number }[];
  linelessCount: number;
  uncostedCount: number;
}

// The cash drawer for one day. `net` is what should physically be in it.
export interface CashPosition {
  opening: number;
  hasSession: boolean;
  status: 'none' | 'open' | 'closed';
  cashSales: number;
  income: number;
  expenses: number;
  adjustments: number;
  net: number;
  counted: number | null;
  expected: number | null;
  difference: number | null;
}

export interface Analytics {
  rangeDays: number;
  revenue: number;
  netSales: number;
  fees: number;
  cogs: number;
  expenses: number;
  purchases: number;
  netProfit: number;
  channel: 'all' | 'pos' | 'whatsapp' | 'ai';
  chargesCreated: number;
  chargesPaid: number;
  conversionPct: number | null;
  messagesIn: number;
  aiReplies: number;
  handoffs: number;
  medianResponseSeconds: number | null;
  revenueByDay: { day: string; amount: number }[];
  messagesByDay: { day: string; incoming: number; outgoing: number }[];
  topProducts: { name: string; qty: number; revenue: number }[];
  salesByMethod: { method: string; total: number; net: number; fees: number; count: number }[];
  salesByChannel: { channel: string; total: number; net: number; count: number }[];
  linelessSales: number;
  topSearches: { query: string; count: number }[];
}
