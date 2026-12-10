"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { packages } from "@/lib/db/schema";
import { requireRole } from "@/lib/auth/guard";
import { audit } from "@/lib/security/audit-log";

export type PackageActionResult = { error: string | null };

function requireAdmin() {
  return requireRole(["super_admin"]);
}

/** Rupees (form input) → paise (Razorpay + catalog unit). */
function toPaise(value: FormDataEntryValue | null): number {
  const n = Number(String(value ?? "").trim());
  if (!Number.isFinite(n)) return NaN;
  return Math.round(n * 100);
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "package"
  );
}

async function readPackageForm(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim() || null;
  const monthlyAmount = toPaise(formData.get("monthly_price"));
  const yearlyAmount = toPaise(formData.get("yearly_price"));
  const staffSeats = Number(String(formData.get("staff_seats") ?? "").trim());
  const roleManagement = formData.get("role_management") === "on";
  const multiVendorLabTests = formData.get("multi_vendor_lab_tests") === "on";
  const badge = String(formData.get("badge") ?? "").trim() || null;
  const sortOrder = Number(String(formData.get("sort_order") ?? "0").trim()) || 0;
  return { name, description, monthlyAmount, yearlyAmount, staffSeats, roleManagement, multiVendorLabTests, badge, sortOrder };
}

function validate(f: Awaited<ReturnType<typeof readPackageForm>>): string | null {
  if (!f.name) return "Package name is required.";
  if (f.name.length > 255) return "Package name must be at most 255 characters.";
  if (!Number.isInteger(f.monthlyAmount) || f.monthlyAmount <= 0) return "Monthly price must be a positive amount.";
  if (!Number.isInteger(f.yearlyAmount) || f.yearlyAmount <= 0) return "Yearly price must be a positive amount.";
  if (!Number.isInteger(f.staffSeats) || f.staffSeats < 0 || f.staffSeats > 999) {
    return "Staff seats must be a whole number between 0 and 999 (0 = no staff accounts).";
  }
  if (f.badge && f.badge.length > 100) return "Badge must be at most 100 characters.";
  return null;
}

/**
 * Create a purchasable plan (packages audit): the id is a stable slug of the
 * name (uniqueness-checked) — it becomes the checkout + package_payments key
 * and the value written to users.package_id on fulfillment, so it can never
 * change after creation.
 */
export async function createPackage(
  _prev: PackageActionResult,
  formData: FormData
): Promise<PackageActionResult> {
  const admin = await requireAdmin();
  const f = await readPackageForm(formData);
  const invalid = validate(f);
  if (invalid) return { error: invalid };

  const base = slugify(f.name);
  let id = base;
  for (let n = 2; ; n++) {
    const [dupe] = await db.select({ id: packages.id }).from(packages).where(eq(packages.id, id)).limit(1);
    if (!dupe) break;
    id = `${base}-${n}`;
  }

  const now = new Date();
  await db.insert(packages).values({
    id,
    name: f.name,
    description: f.description,
    monthlyAmount: f.monthlyAmount,
    yearlyAmount: f.yearlyAmount,
    staffSeats: f.staffSeats,
    roleManagement: f.roleManagement,
    multiVendorLabTests: f.multiVendorLabTests,
    badge: f.badge,
    sortOrder: f.sortOrder,
    createdAt: now,
    updatedAt: now,
  });

  audit.settingsUpdated(admin.id, { action: "package_created", packageId: id, name: f.name });
  revalidatePath("/super-admin/packages");
  revalidatePath("/pricing");
  return { error: null };
}

/** Edit an existing plan's price/seats/features. The id (checkout key) is immutable. */
export async function updatePackage(
  _prev: PackageActionResult,
  formData: FormData
): Promise<PackageActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("id") ?? "").trim();
  if (!id) return { error: "Missing package." };

  const f = await readPackageForm(formData);
  const invalid = validate(f);
  if (invalid) return { error: invalid };

  const [existing] = await db.select({ id: packages.id }).from(packages).where(eq(packages.id, id)).limit(1);
  if (!existing) return { error: "Package not found." };

  await db
    .update(packages)
    .set({
      name: f.name,
      description: f.description,
      monthlyAmount: f.monthlyAmount,
      yearlyAmount: f.yearlyAmount,
      staffSeats: f.staffSeats,
      roleManagement: f.roleManagement,
      multiVendorLabTests: f.multiVendorLabTests,
      badge: f.badge,
      sortOrder: f.sortOrder,
      updatedAt: new Date(),
    })
    .where(eq(packages.id, id));

  audit.settingsUpdated(admin.id, { action: "package_updated", packageId: id, name: f.name });
  revalidatePath("/super-admin/packages");
  revalidatePath("/pricing");
  return { error: null };
}

/**
 * Deactivate/activate a plan. Deactivation hides it from the live pricing
 * page and checkout; existing buyers keep their entitlements (their
 * users.package_id still resolves through getPackagePlan — fail-open).
 */
export async function togglePackage(packageId: string): Promise<PackageActionResult> {
  const admin = await requireAdmin();
  const [row] = await db.select({ id: packages.id, isActive: packages.isActive }).from(packages).where(eq(packages.id, packageId)).limit(1);
  if (!row) return { error: "Package not found." };

  await db.update(packages).set({ isActive: !row.isActive, updatedAt: new Date() }).where(eq(packages.id, packageId));
  audit.settingsUpdated(admin.id, {
    action: row.isActive ? "package_deactivated" : "package_activated",
    packageId,
  });
  revalidatePath("/super-admin/packages");
  revalidatePath("/pricing");
  return { error: null };
}
