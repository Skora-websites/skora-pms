"use client";

import { useActionState } from "react";
import { PlusCircle } from "lucide-react";
import { createTransaction } from "../actions";

type Category = { id: number; name: string };

const initialState = { error: null as string | null };

/**
 * Expense entry form (billing audit §7.2) — the ledger module is now
 * Expenses-only. The old Income/Expense toggle and income-category select are
 * gone; every entry is written as an expense (type = 2).
 */
export function TransactionForm({ expenseTypes }: { expenseTypes: Category[] }) {
  const [state, formAction, pending] = useActionState(createTransaction, initialState);
  const today = new Date().toLocaleDateString("en-CA");

  return (
    <div className="card h-fit p-7">
      <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Add expense</h2>
      <form action={formAction} className="mt-5 space-y-5">
        {/* Expenses only — the type is fixed at 2 (expense). */}
        <input type="hidden" name="type" value="2" />

        <div>
          <label htmlFor="amount" className="label">
            Amount (₹) <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          <input id="amount" name="amount" type="number" min="0.01" step="0.01" required placeholder="0.00" className="input" />
        </div>

        <div>
          <label htmlFor="date" className="label">
            Date <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          <input id="date" name="date" type="date" required defaultValue={today} className="input" />
        </div>

        {expenseTypes.length > 0 && (
          <div>
            <label htmlFor="category" className="label">
              Category <span aria-hidden="true" className="text-red-500">*</span>
            </label>
            <select id="category" name="expense_type_id" className="input" defaultValue="" required>
              <option value="" disabled>Select category…</option>
              {expenseTypes.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor="description" className="label">Description</label>
          <input id="description" name="description" placeholder="What was this expense for?" className="input" />
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="payment_method" className="label">Paid via</label>
            <select id="payment_method" name="payment_method" className="input" defaultValue="">
              <option value="" disabled>Select...</option>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="netbanking">Net banking</option>
            </select>
          </div>
          <div>
            <label htmlFor="reference_number" className="label">Reference no.</label>
            <input id="reference_number" name="reference_number" placeholder="e.g. UTR / receipt" className="input" />
          </div>
        </div>

        <div>
          <label htmlFor="file" className="label">Receipt (optional)</label>
          <input
            id="file"
            name="file"
            type="file"
            accept="application/pdf,image/jpeg,image/png"
            className="input file-input"
          />
          <p className="mt-1 text-xs text-slate-400">PDF, JPG or PNG · under 3 MB</p>
        </div>

        {state.error && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{state.error}</p>
        )}

        <button type="submit" disabled={pending} className="btn-primary w-full !rounded-xl !py-3.5">
          <PlusCircle className="h-4 w-4" />
          {pending ? "Saving…" : "Add expense"}
        </button>
      </form>
    </div>
  );
}
