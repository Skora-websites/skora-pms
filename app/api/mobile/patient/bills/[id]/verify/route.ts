import { NextRequest } from "next/server";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { billings, transactions } from "@/lib/db/schema";
import { apiError, apiOk, requireMobileUser } from "@/app/api/mobile/_helpers";
import {
  fetchRazorpayOrder,
  fetchRazorpayPayment,
  verifyRazorpaySignature,
} from "@/lib/packages/razorpay";
import { todayStr } from "@/lib/utils";
import { recordLedgerSplit } from "@/lib/billing/ledger";
import { notifyUser } from "@/lib/notifications/service";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * POST /api/mobile/patient/bills/[id]/verify
 * Verifies Razorpay payment signature and marks the bill paid.
 *
 * Three invariants close the verify surface (security audit run-1, finding
 * bill-verify-no-auth-cross-order-replay):
 *   1. AUTH — only the bill's own patient may verify (the parity the deleted
 *      checkout route enforced; this twin had lost it entirely).
 *   2. BINDING — the presented Razorpay order must be an order THIS system
 *      created FOR THIS BILL. The checkout flow stamps the bill id into the
 *      order notes at creation; the verify path fetches the order server-side
 *      and requires notes.billId to match the path bill. A package payment's
 *      order carries no bill note and is refused here — it can only fulfill
 *      its own package through /api/packages/verify.
 *   3. SINGLE USE — a Razorpay payment id is applied at most once: the
 *      ledger insert is skipped when a razorpay transaction with the same
 *      reference already exists (checked inside the write transaction, so a
 *      concurrent replay rolls back instead of double-crediting).
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;

  const { id } = await params;
  const billId = Number(id);
  if (!Number.isInteger(billId)) {
    return apiError("Invalid bill ID", 400);
  }

  const gate = await authorizeObject(user, "billing", "update", "bill", billId);
  if (!gate.ok) return denialResponse(gate, request);

  let body: { orderId?: string; paymentId?: string; signature?: string };
  try {
    body = await request.json();
  } catch {
    return apiError("Invalid request body", 400);
  }

  const { orderId, paymentId, signature } = body;
  if (!orderId || !paymentId || !signature) {
    return apiError("Missing payment verification details", 400);
  }

  // 1. Signature check
  const validSignature = verifyRazorpaySignature({ orderId, paymentId, signature });
  if (!validSignature) {
    return apiError("Invalid payment signature", 400);
  }

  // 2. Authoritative server check against Razorpay API
  const payment = await fetchRazorpayPayment(paymentId);
  if (!payment) {
    return apiError("Payment record not found on Razorpay", 400);
  }

  if (payment.status !== "captured") {
    return apiError(`Payment is not in captured state (status: ${payment.status})`, 400);
  }

  if (payment.order_id !== orderId) {
    return apiError("Payment does not match the requested order", 400);
  }

  // 3. Order binding — the order must have been created by this system FOR
  // THIS BILL (the checkout flow stamps billId into the order notes). A
  // missing or mismatched note refuses the payment: package orders fulfill
  // through their own route, and a foreign order must never credit a bill.
  let order: Awaited<ReturnType<typeof fetchRazorpayOrder>> = null;
  try {
    order = await fetchRazorpayOrder(orderId);
  } catch {
    return apiError("Payment confirmation is delayed. Please retry shortly.", 502);
  }
  const notesBillId = Number(order?.notes?.billId);
  if (!order || !Number.isInteger(notesBillId) || notesBillId !== billId) {
    return apiError("This payment was not made for this bill", 400);
  }

  const [bill] = await db
    .select({
      id: billings.id,
      billNumber: billings.billNumber,
      patientId: billings.patientId,
      doctorId: billings.doctorId,
      totalAmount: billings.totalAmount,
      receivedAmount: billings.receivedAmount,
      pendingAmount: billings.pendingAmount,
      status: billings.status,
    })
    .from(billings)
    .where(
      and(
        eq(billings.id, billId),
        eq(billings.patientId, user.id), // only the bill's own patient
        isNull(billings.deletedAt)
      )
    );

  if (!bill) {
    return apiError("Bill not found", 404);
  }

  const paidAmount = Number(payment.amount) / 100;

  // 4. Atomically update bill and insert doctor's income transaction row
  const incomeDoctorId = bill.doctorId ?? bill.patientId;

  // Status honesty fix (audit S-fix): a PARTIAL Razorpay payment must not
  // mark the bill `paid`. The old code set status: "paid" unconditionally,
  // leaving bills with pendingAmount > 0 and status paid — an inconsistency
  // the ledger would then split on the wrong basis.
  const newPending = Math.max(0, Number(bill.pendingAmount ?? "0") - paidAmount);
  const newStatus = newPending <= 0 ? "paid" : "partial";

  let alreadyApplied = false;
  await db.transaction(async (tx) => {
    // SINGLE USE: a razorpay payment id maps to at most one ledger row. The
    // check runs inside the write transaction, so a concurrent replay either
    // sees the committed row or serializes behind it — never double-credits.
    const [dupe] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(eq(transactions.referenceNumber, paymentId), eq(transactions.paymentMethod, "razorpay")))
      .limit(1);
    if (dupe) {
      alreadyApplied = true;
      return;
    }

    await tx
      .update(billings)
      .set({
        receivedAmount: sql`CAST(${bill.receivedAmount ?? "0"} AS DECIMAL(12,2)) + CAST(${paidAmount} AS DECIMAL(12,2))`,
        pendingAmount: sql`GREATEST(0, CAST(${bill.pendingAmount ?? "0"} AS DECIMAL(12,2)) - CAST(${paidAmount} AS DECIMAL(12,2)))`,
        status: newStatus,
        paymentMethod: "upi",
      })
      .where(eq(billings.id, billId));

    await tx.insert(transactions).values({
      userId: incomeDoctorId,
      type: 1, // income attributed to provider ledger
      amount: String(paidAmount),
      date: todayStr(),
      status: "approved",
      billingId: bill.id,
      referenceNumber: paymentId,
      paymentMethod: "razorpay",
      description: `Online payment via Razorpay for Bill #${bill.billNumber}`,
      createdBy: "patient",
    });
  });

  if (alreadyApplied) {
    return apiError("This payment has already been applied", 409);
  }

  // Owner/doctor split at rest (spec Flow 5) — only when the bill is now
  // fully paid. Idempotent + never throws.
  if (newStatus === "paid") await recordLedgerSplit(billId);

  // Notify Patient
  if (bill.patientId) {
    void notifyUser({
      userId: bill.patientId,
      title: "Payment Successful ✅",
      message: `Your payment of ₹${paidAmount} for Bill #${bill.billNumber} has been received.`,
      type: "payment",
      link: "/records",
    });
  }

  // Notify Doctor
  if (bill.doctorId) {
    void notifyUser({
      userId: bill.doctorId,
      title: "Payment Received 💳",
      message: `Payment of ₹${paidAmount} received for Bill #${bill.billNumber}.`,
      type: "payment",
      link: "/billing",
    });
  }

  return apiOk({
    success: true,
    billId: bill.id,
    billNumber: bill.billNumber,
    paymentId,
    amount: paidAmount,
  });
}
