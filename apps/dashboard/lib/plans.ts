/** Soles per month, as sold today. Same numbers as apps/engine/src/modules/manual-plans.ts. */
export const PLAN_PRICE: Record<string, number> = { basico: 39, avanzado: 79, pro: 139 };
/** A year in one payment, 5% less. Same rule as the engine (manual-plans.ts), which has the last word. */
export const yearPrice = (monthly: number) => Math.floor(monthly * 12 * 95 / 100);
