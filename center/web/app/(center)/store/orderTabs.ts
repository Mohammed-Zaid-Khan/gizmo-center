import { STORE_ORDER_STATUS_LABELS, type StoreOrderStatus } from "@gizmocare/shared";

/** Order filters on Center → Store. Plain module, so the server page and the client view can both use it. */
export type OrderTab = StoreOrderStatus | "open" | "all";
export const ORDER_TABS: OrderTab[] = ["open", "SHIPPED", "PENDING_PAYMENT", "DELIVERED", "CANCELLED", "all"];
export const ORDER_TAB_LABELS: Record<OrderTab, string> = { ...STORE_ORDER_STATUS_LABELS, open: "To pack and ship", SHIPPED: "On the way", all: "All" };
