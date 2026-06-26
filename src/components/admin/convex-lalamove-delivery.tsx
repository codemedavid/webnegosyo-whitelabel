"use client";

import { useEffect, useRef, useState } from "react";
import { Bike, RefreshCw, XCircle, Phone, Globe, Loader2, Zap } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  useBookLalamove,
  useSyncLalamoveStatus,
  useCancelLalamove,
  useAddLalamovePriorityFee,
} from "@/hooks/use-convex-orders";
import {
  getLalamoveDeliveryView,
  type LalamoveOrderView,
} from "@/lib/lalamove-delivery-view";

/** Preset priority-fee amounts (PHP) — a tip helps match a driver faster. */
const PRIORITY_FEE_OPTIONS = ["20", "50", "100"] as const;

type ActionResult = { success: boolean; error?: string };

interface ConvexLalamoveDeliveryProps {
  orderId: string;
  order: LalamoveOrderView;
}

type BusyKind = "book" | "sync" | "cancel" | "fee";

export function ConvexLalamoveDelivery({ orderId, order }: ConvexLalamoveDeliveryProps) {
  const bookLalamove = useBookLalamove();
  const syncStatus = useSyncLalamoveStatus();
  const cancelLalamove = useCancelLalamove();
  const addPriorityFee = useAddLalamovePriorityFee();

  const [busy, setBusy] = useState<BusyKind | null>(null);
  const autoSyncedRef = useRef(false);

  const view = getLalamoveDeliveryView(order);

  // Refresh status once when the sheet opens on an active booking so the
  // merchant sees live driver/status instead of whatever was last persisted.
  useEffect(() => {
    if (!view.shouldAutoSync || autoSyncedRef.current) return;
    autoSyncedRef.current = true;
    void (syncStatus({ orderId }) as Promise<ActionResult>).catch(() => {
      // Best-effort background refresh — surfaced manually via the Sync button.
    });
  }, [view.shouldAutoSync, orderId, syncStatus]);

  if (view.stage === "none") return null;

  async function run(kind: BusyKind, fn: () => Promise<ActionResult>, success: string) {
    setBusy(kind);
    try {
      const result = await fn();
      if (result?.success) {
        toast.success(success);
      } else {
        toast.error(result?.error ?? "Something went wrong");
      }
    } catch {
      toast.error("Failed to reach the delivery service");
    } finally {
      setBusy(null);
    }
  }

  const handleBook = () =>
    run(
      "book",
      () => bookLalamove({ orderId }) as Promise<ActionResult>,
      "Rider booking requested. Searching for a driver…"
    );

  const handleSync = () =>
    run("sync", () => syncStatus({ orderId }) as Promise<ActionResult>, "Delivery status updated");

  const handleCancel = () => {
    if (!window.confirm("Cancel this Lalamove delivery?")) return;
    void run("cancel", () => cancelLalamove({ orderId }) as Promise<ActionResult>, "Delivery cancelled");
  };

  const handlePriorityFee = (amount: string) =>
    run(
      "fee",
      () => addPriorityFee({ orderId, amount }) as Promise<ActionResult>,
      `₱${amount} priority fee added`
    );

  const statusBadgeVariant = view.isFinal ? "secondary" : "default";

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm">
          <Bike className="size-4" />
          Lalamove Delivery
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {view.stage === "quotation" ? (
          <>
            <p className="text-sm text-muted-foreground">
              A delivery quote is ready. Book a rider when you&apos;re ready to dispatch this order.
            </p>
            <Button className="w-full" onClick={handleBook} disabled={busy !== null}>
              {busy === "book" ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Bike className="size-4" />
              )}
              Book Rider
            </Button>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Status</span>
              <Badge variant={statusBadgeVariant} className="text-[10px]">
                {view.statusLabel}
              </Badge>
            </div>

            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Driver</span>
              {view.hasDriver ? (
                <span className="font-medium">{order.lalamoveDriverName}</span>
              ) : view.isSearchingDriver ? (
                <span className="text-muted-foreground">Searching…</span>
              ) : (
                <span className="text-muted-foreground">—</span>
              )}
            </div>

            {order.lalamoveDriverPhone && (
              <a
                href={`tel:${order.lalamoveDriverPhone}`}
                className="flex items-center justify-between text-sm"
              >
                <span className="text-muted-foreground">Phone</span>
                <span className="flex items-center gap-1 text-blue-600 hover:underline">
                  <Phone className="size-3.5" />
                  {order.lalamoveDriverPhone}
                </span>
              </a>
            )}

            {order.lalamoveTrackingUrl && (
              <a
                href={order.lalamoveTrackingUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-sm text-blue-600 hover:underline"
              >
                <Globe className="size-3.5" />
                Track delivery
              </a>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              {view.canSync && (
                <Button variant="outline" size="sm" onClick={handleSync} disabled={busy !== null}>
                  {busy === "sync" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <RefreshCw className="size-4" />
                  )}
                  Sync
                </Button>
              )}
              {view.canAddPriorityFee &&
                PRIORITY_FEE_OPTIONS.map((amount) => (
                  <Button
                    key={amount}
                    variant="outline"
                    size="sm"
                    onClick={() => handlePriorityFee(amount)}
                    disabled={busy !== null}
                  >
                    <Zap className="size-4" />
                    ₱{amount}
                  </Button>
                ))}
              {view.canCancel && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleCancel}
                  disabled={busy !== null}
                >
                  {busy === "cancel" ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <XCircle className="size-4" />
                  )}
                  Cancel
                </Button>
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
