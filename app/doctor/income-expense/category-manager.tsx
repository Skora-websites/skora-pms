"use client";

import { useActionState, useState } from "react";
import { Pencil, Plus, Tag, Trash2 } from "lucide-react";
import {
  createExpenseType,
  updateExpenseType,
  deleteExpenseType,
} from "./actions";

type Category = { id: number; name: string };

const initialState = { error: null as string | null };

/**
 * Expense category manager (billing audit §7.2) — the ledger module is now
 * Expenses-only, so income categories are no longer manageable here. Income
 * categories used by legacy entries are left untouched in the database.
 */
export function CategoryManager({
  expenseTypes,
  canManage = false,
}: {
  expenseTypes: Category[];
  /** specs/ui-permission-parity: from the server's permission answer. */
  canManage?: boolean;
}) {
  const [createState, createAction, createPending] = useActionState(createExpenseType, initialState);
  const [editing, setEditing] = useState<Category | null>(null);
  const [editState, editAction, editPending] = useActionState(updateExpenseType, initialState);

  const handleDelete = async (id: number) => {
    if (!window.confirm("Deactivate this category? Existing entries keep their category.")) return;
    await deleteExpenseType(id);
  };

  if (editing) {
    return (
      <div className="card p-7">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Edit expense category</h2>
            <p className="text-xs text-slate-400">Update the category name.</p>
          </div>
          <button type="button" onClick={() => setEditing(null)} className="btn-secondary !py-2 !px-3 text-xs">
            Cancel
          </button>
        </div>
        <form action={editAction} className="space-y-4">
          <input type="hidden" name="id" value={editing.id} />
          <div>
            <label htmlFor="cat-edit-name" className="label">Name</label>
            <input id="cat-edit-name" name="name" className="input" required defaultValue={editing.name} />
          </div>
          {editState.error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{editState.error}</p>
          )}
          <button type="submit" disabled={editPending} className="btn-primary w-full">
            <Pencil className="h-4 w-4" />
            {editPending ? "Saving..." : "Save changes"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="card p-7">
      {canManage ? null : (
        <p className="mb-4 text-xs text-slate-400">Category management requires the income-expense permission.</p>
      )}
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-100 text-brand-800">
          <Tag className="h-4 w-4" />
        </span>
        <div>
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Expense categories</h2>
          <p className="text-xs text-slate-400">Categories used to classify clinic expenses.</p>
        </div>
      </div>

      {canManage ? (
      <form action={createAction} className="mt-5 space-y-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4">
        <div>
          <label htmlFor="cat-name" className="label">New expense category</label>
          <input id="cat-name" name="name" className="input" required placeholder="e.g. Rent, Supplies" />
        </div>
        {createState.error && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{createState.error}</p>
        )}
        <button type="submit" disabled={createPending} className="btn-secondary w-full !py-2.5 text-xs">
          <Plus className="h-4 w-4" />
          {createPending ? "Adding..." : "Add expense category"}
        </button>
      </form>
      ) : null}

      <ul className="mt-5 divide-y divide-slate-100">
        {expenseTypes.length === 0 && (
          <li className="py-6 text-center text-sm text-slate-400">
            No expense categories yet. Add your first one above.
          </li>
        )}
        {expenseTypes.map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-3 py-3">
            <p className="text-sm font-semibold text-ink">{c.name}</p>
            {canManage ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setEditing(c)}
                  aria-label={`Edit ${c.name}`}
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-brand-700"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(c.id)}
                  aria-label={`Delete ${c.name}`}
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
