import "server-only";

/**
 * The billing domain service (specs/domain-services — the financial
 * invariants' single owner).
 *
 * Facade over the canonical implementations: the doctor billing actions own
 * create/update/collect/delete WITH their GST and ledger invariants (bill +
 * line items + ledger post in one transaction); the query layer owns the
 * scoped reads. Sensitive billing writes never go through generic CRUD —
 * this module is the only sanctioned surface.
 */

export {
  createBill,
  updateBill,
  collectCreditPayment,
  deleteBill,
  createBillingType,
  updateBillingType,
  deleteBillingType,
} from "@/app/doctor/billing/actions";

export {
  getBillingOverview,
  getBillingTypes,
  getBillById,
  getDoctorPatients,
} from "@/lib/queries/doctor";

export { getPatientBills, getPatientPaymentHistory } from "@/lib/queries/patient";
