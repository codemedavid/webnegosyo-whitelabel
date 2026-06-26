/**
 * Pure, framework-agnostic view-state for an order's Lalamove delivery.
 *
 * MIRROR of `src/lib/lalamove-delivery-view.ts` in the web app. The merchant
 * app is a separate package and cannot import from `src/`, so this file must be
 * kept byte-for-byte identical in behaviour. Unit tests live with the web copy.
 */

export interface LalamoveOrderView {
  lalamoveQuotationId?: string | null;
  lalamoveOrderId?: string | null;
  lalamoveStatus?: string | null;
  lalamoveDriverName?: string | null;
  lalamoveDriverPhone?: string | null;
  lalamoveTrackingUrl?: string | null;
}

export type LalamoveStage = "none" | "quotation" | "booked";

export interface LalamoveDeliveryView {
  stage: LalamoveStage;
  statusLabel: string;
  isFinal: boolean;
  isSearchingDriver: boolean;
  hasDriver: boolean;
  canBook: boolean;
  canSync: boolean;
  canCancel: boolean;
  canAddPriorityFee: boolean;
  shouldAutoSync: boolean;
}

const FINAL_STATUSES = new Set([
  "DELIVERED",
  "COMPLETED",
  "CANCELLED",
  "CANCELED",
  "EXPIRED",
  "REJECTED",
]);

const STATUS_LABELS: Record<string, string> = {
  ASSIGNING_DRIVER: "Finding a rider…",
  ASSIGNING: "Finding a rider…",
  ASSIGNED: "Rider assigned",
  ON_GOING: "Rider on the way",
  PICKED_UP: "Order picked up",
  IN_TRANSIT: "On the way",
  DELIVERED: "Delivered",
  COMPLETED: "Delivered",
  CANCELLED: "Cancelled",
  CANCELED: "Cancelled",
  EXPIRED: "Expired",
  REJECTED: "Rejected",
};

function isNonEmpty(value?: string | null): boolean {
  return typeof value === "string" && value.trim() !== "";
}

export function formatLalamoveStatus(status?: string | null): string {
  if (!isNonEmpty(status)) return "Booked";
  const normalized = (status as string).trim().toUpperCase();
  return STATUS_LABELS[normalized] ?? (status as string);
}

export function getLalamoveDeliveryView(order: LalamoveOrderView): LalamoveDeliveryView {
  const hasQuotation = isNonEmpty(order.lalamoveQuotationId);
  const hasOrder = isNonEmpty(order.lalamoveOrderId);

  const status = order.lalamoveStatus ?? "";
  const isFinal = FINAL_STATUSES.has(status.trim().toUpperCase());

  const stage: LalamoveStage = hasOrder ? "booked" : hasQuotation ? "quotation" : "none";

  const hasDriver = stage === "booked" && isNonEmpty(order.lalamoveDriverName);
  const isSearchingDriver = stage === "booked" && !isFinal && !hasDriver;
  const isActiveBooking = stage === "booked" && !isFinal;

  const statusLabel =
    stage === "quotation"
      ? "Quote ready"
      : stage === "booked"
        ? formatLalamoveStatus(status)
        : "";

  return {
    stage,
    statusLabel,
    isFinal,
    isSearchingDriver,
    hasDriver,
    canBook: stage === "quotation",
    canSync: isActiveBooking,
    canCancel: isActiveBooking,
    canAddPriorityFee: isActiveBooking,
    shouldAutoSync: isActiveBooking,
  };
}
