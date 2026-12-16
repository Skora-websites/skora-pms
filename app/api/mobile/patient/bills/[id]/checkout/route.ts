import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { billings } from "@/lib/db/schema";
import { requireMobileUser, withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import {
  createRazorpayOrder,
  getRazorpayKeyId,
  isRazorpayConfigured,
} from "@/lib/packages/razorpay";

import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * POST /api/mobile/patient/bills/[id]/checkout — create the Razorpay order
 * for the pending balance of the caller's OWN bill (restored after the
 * dead-API cleanup removed it while its verify twin survived — security
 * audit run-1, finding bill-verify-no-auth-cross-order-replay).
 *
 * The order carries `notes.billId` — that note IS the binding the verify
 * path enforces server-side (POST .../verify fetches the order and requires
 * notes.billId to match the bill in the URL), so a payment can only ever be
 * applied to the bill it was created for.
 */
export const POST = withApi(async (request: Request, ctx: { params: Promise<{ id: string }> }) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const user = await requireMobileUser();
  if (user instanceof Response) return user;

  const { id } = await ctx.params;
  const billId = Number(id);
  if (!Number.isInteger(billId)) {
    throw new ApiError("VALIDATION_FAILED", "Invalid bill ID", 400);
  }

  // The decision function: role floor + object scope — another patient's
  // bill answers the 404-equivalent before any payment logic runs.
  const gate = await authorizeObject(user, "billing", "update", "bill", billId);
  if (!gate.ok) return denialResponse(gate, request);

  const [bill] = await db
    .select({
      id: billings.id,
      billNumber: billings.billNumber,
      patientId: billings.patientId,
      totalAmount: billings.totalAmount,
      receivedAmount: billings.receivedAmount,
      pendingAmount: billings.pendingAmount,
      status: billings.status,
    })
    .from(billings)
    .where(
      and(
        eq(billings.id, billId),
        eq(billings.patientId, user.id), // only the caller's own bill
        isNull(billings.deletedAt)
      )
    );

  if (!bill) {
    throw new ApiError("NOT_FOUND", "Bill not found", 404);
  }

  const pending = Number(bill.pendingAmount ?? 0);
  if (pending <= 0 || bill.status === "paid") {
    throw new ApiError("BILLING_INVALID", "This bill has already been paid in full", 400);
  }

  if (!isRazorpayConfigured()) {
    throw new ApiError("INTERNAL", "Online payments are currently not configured on this server", 503);
  }

  let order;
  try {
    order = await createRazorpayOrder({
      amount: Math.round(pending * 100),
      receipt: bill.billNumber.slice(0, 39),
      notes: {
        billId: String(bill.id),
        billNumber: bill.billNumber,
        patientId: String(user.id),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to create payment order";
    throw new ApiError("INTERNAL", msg, 502);
  }

  const keyId = getRazorpayKeyId();
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "");
  const checkoutUrl = `${appUrl}/pay/bill/${bill.id}?order_id=${encodeURIComponent(order.id)}`;

  return {
    data: {
      orderId: order.id,
      keyId,
      amount: pending,
      currency: "INR",
      billNumber: bill.billNumber,
      checkoutUrl,
    },
  };
});
