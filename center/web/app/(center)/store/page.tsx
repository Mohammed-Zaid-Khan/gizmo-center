import type { Metadata } from "next";
import { Suspense } from "react";
import {
  formatRupees,
  STORE_CATEGORIES,
  STORE_LOW_STOCK,
  type ServiceRow,
  type StoreCategory,
  type StoreOrderRow,
  type StoreProductRow,
  type StoreSummary,
} from "@gizmocare/shared";
import { ICONS } from "@/components/Icon";
import { PageHeader, Skeleton, StatCard, TabBar } from "@/components/ui/bits";
import { apiGet, canEdit, getCurrentStaff } from "@/lib/api";
import { OrdersView } from "./OrdersView";
import { ORDER_TABS, type OrderTab } from "./orderTabs";
import { ProductsView } from "./ProductsView";

export const metadata: Metadata = { title: "Store" };

type StoreTab = "orders" | "products" | "low";
type SP = Promise<Record<string, string | string[] | undefined>>;
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 80) : "");

export default function StorePage({ searchParams }: PageProps<"/store">) {
  return (
    <div className="mx-auto max-w-300">
      <PageHeader title="Store" subtitle="Parts and accessories sold on the website: orders to pack and ship, products and stock." />
      <Suspense fallback={<CardsSkeleton />}>
        <StoreCards />
      </Suspense>
      <Suspense fallback={<Skeleton className="mt-8 h-105" />}>
        <StoreData searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function StoreCards() {
  const { summary: s } = await apiGet<{ summary: StoreSummary }>("/store-orders/summary");
  const cards = [
    {
      label: "To ship",
      value: s.toShip,
      hint: s.inTransit ? `${s.inTransit} on the way to customers` : "Paid orders to pack and send",
      icon: ICONS.send,
      href: "/store?tab=orders&status=open",
    },
    { label: "Waiting for payment", value: s.awaitingPayment, hint: "Customer hasn't finished paying", icon: ICONS.clock, href: "/store?tab=orders&status=PENDING_PAYMENT" },
    { label: "Sales this month", value: formatRupees(s.salesMonthPaise), hint: `${s.ordersMonth} paid order${s.ordersMonth === 1 ? "" : "s"}`, icon: ICONS.rupee, href: "/store?tab=orders&status=all" },
    {
      label: "Low stock",
      value: s.lowStock + s.outOfStock,
      hint: `Products with ${STORE_LOW_STOCK} or fewer left`,
      note: s.outOfStock ? `${s.outOfStock} out of stock` : undefined,
      icon: ICONS.alert,
      href: "/store?tab=low",
    },
  ];
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
      {cards.map((c) => (
        <StatCard key={c.label} {...c} />
      ))}
    </div>
  );
}

function CardsSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4" aria-hidden="true">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="h-37.5 rounded-3xl bg-card" />
      ))}
    </div>
  );
}

async function StoreData({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const tab: StoreTab = sp.tab === "products" || sp.view === "products" ? "products" : sp.tab === "low" ? "low" : "orders";
  const q = str(sp.q);
  const [staff, { summary }, { products }] = await Promise.all([
    getCurrentStaff(),
    apiGet<{ summary: StoreSummary }>("/store-orders/summary"),
    apiGet<{ products: StoreProductRow[] }>("/store-products"),
  ]);
  const low = products.filter((p) => p.isActive && p.stockQty <= STORE_LOW_STOCK).sort((a, b) => a.stockQty - b.stockQty);
  const tabs = (
    <TabBar
      label="Store"
      items={[
        { href: "/store?tab=orders", label: "Orders", count: summary.toShip, active: tab === "orders" },
        { href: "/store?tab=products", label: "Products", count: products.length, active: tab === "products" },
        { href: "/store?tab=low", label: "Low stock", count: low.length, active: tab === "low" },
      ]}
    />
  );

  if (tab === "orders") {
    const status = ORDER_TABS.includes(sp.status as OrderTab) ? (sp.status as OrderTab) : "open";
    const { orders } = await apiGet<{ orders: StoreOrderRow[] }>(`/store-orders?${new URLSearchParams({ status, ...(q ? { q } : {}) }).toString()}`);
    return <OrdersView tabs={tabs} status={status} q={q} orders={orders} canCancel={canEdit(staff.role)} />;
  }

  const { services } = await apiGet<{ services: ServiceRow[] }>("/services");
  const category = STORE_CATEGORIES.includes(sp.category as StoreCategory) ? (sp.category as StoreCategory) : null;
  const words = q.toLowerCase();
  const shown = (tab === "low" ? low : products).filter((p) => (!category || p.category === category) && (!words || p.name.toLowerCase().includes(words)));
  return <ProductsView tabs={tabs} mode={tab} products={shown} services={services} category={category} q={q} canEdit={canEdit(staff.role)} />;
}
