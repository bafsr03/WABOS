import { redirect } from 'next/navigation';

// Inventario is a tab of Productos now. Bookmarks and the old deep link
// (/inventory?product=12, which opened that product's movement history) keep
// working — the query decides which tab to land on, which is why this is a
// redirect here and not a static rule in next.config.
export default async function InventoryRedirect({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  const { product } = await searchParams;
  redirect(product ? `/catalog?tab=movimientos&product=${encodeURIComponent(product)}` : '/catalog?tab=inventario');
}
