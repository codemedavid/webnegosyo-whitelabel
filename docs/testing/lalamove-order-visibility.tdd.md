# TDD Evidence — Lalamove status visibility & rider booking

**Date:** 2026-06-20 · **Branch:** feat/order-visibility-notifications

## Problem

Merchants placed delivery orders, received a Lalamove quote, but could not see the
delivery status or book a rider — on the **web order management** (Convex order
sheet) and the **merchant mobile app**.

## Root cause

For Convex-configured tenants both surfaces read the Convex order.
- Web `convex-order-sheet.tsx` only rendered Lalamove info when `lalamoveStatus`
  was already set — and offered no way to book → merchants saw nothing.
- `createOrderConvex` never wrote `deliveryAddress` to the Convex order (it lived
  only in `customerData.delivery_address`), and `bookLalamove` requires it — so
  booking would have failed with "Order missing delivery details".

## User journeys

1. As a merchant, when an order has a Lalamove quote, I see a "Book Rider" button so I know I can dispatch.
2. As a merchant, after booking, I see live status, driver name/phone, and a tracking link, and can sync/cancel/add a priority fee.
3. As a merchant, opening an active booking auto-refreshes status so it isn't stale.

## RED → GREEN

| # | Guarantee | Test | Result |
|---|-----------|------|--------|
| 1 | View-state derives stage none/quotation/booked + allowed actions from an order | `tests/unit/lalamove-delivery-view.test.ts` | RED (module missing) → GREEN (22) |
| 2 | Raw Lalamove statuses map to friendly labels, case-insensitive, with fallbacks | same file | GREEN |
| 3 | Delivery address/coords project from `customerData` into Convex columns | `tests/unit/convex-delivery-fields.test.ts` | RED (module missing) → GREEN (5) |

Commands:
- `npx jest tests/unit/lalamove-delivery-view.test.ts` → 22 passed
- `npx jest tests/unit/convex-delivery-fields.test.ts` → 5 passed
- `npx jest` → **976 passed, 69 suites**
- `npx tsc --noEmit` (web, mobile, convex) → clean · `eslint` → clean

## Implementation

- `src/lib/lalamove-delivery-view.ts` (+ mirror `webnegosyo-app/lib/…`) — shared pure view-state.
- `src/lib/convex-delivery-fields.ts` — resolve delivery columns from customerData.
- `src/hooks/use-convex-orders.ts` — Convex action hooks (book/sync/cancel/priority).
- `src/components/admin/convex-lalamove-delivery.tsx` — new web delivery card; mounted in `convex-order-sheet.tsx`.
- `webnegosyo-app/components/LalamoveDeliveryCard.tsx` — uses shared view-state + auto-sync on open.
- `src/lib/orders-service.ts` — `createOrderConvex` now writes `deliveryAddress`/lat/lng.
- `convex-template/convex/lalamove.ts` — `bookLalamove` falls back to `customerData.delivery_address` (fixes existing orders).

## Known gaps / follow-ups

- **Deploy required:** Convex change ships via bundle. `npm run convex:prebundle`
  was run and `CURRENT_SCHEMA_VERSION` bumped 11→12; superadmin must re-deploy
  Convex to all tenants for the existing-order fallback to take effect. New web
  orders already carry `deliveryAddress` and work without the redeploy.
- No automatic background polling — status refreshes once on open and on manual Sync.
- UI components are not unit-tested (logic extracted to tested pure helpers); E2E left as a follow-up.
