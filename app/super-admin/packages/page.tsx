import type { Metadata } from "next";
import { asc } from "drizzle-orm";
import { Package as PackageIcon } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { db } from "@/lib/db";
import { packages } from "@/lib/db/schema";
import { PageHeader, EmptyState } from "@/components/ui/dashboard-ui";
import { PackagesTable, type PackageRow } from "./packages-client";

export const metadata: Metadata = { title: "Packages · Super Admin" };

/**
 * The purchasable plan catalog (packages audit). Plans created here go live
 * on the pricing page immediately, and the entitlements gates enforce
 * exactly the selected features + seat count for whoever buys them. The raw
 * rows are read here (isActive/sortOrder never survive the plan mapping).
 */
export default async function SuperAdminPackagesPage() {
  await requireRole(["super_admin"]);
  const rows = await db
    .select()
    .from(packages)
    .orderBy(asc(packages.sortOrder), asc(packages.monthlyAmount));

  const list: PackageRow[] = rows.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    monthlyAmount: p.monthlyAmount,
    yearlyAmount: p.yearlyAmount,
    staffSeats: p.staffSeats,
    roleManagement: p.roleManagement,
    multiVendorLabTests: p.multiVendorLabTests,
    isActive: p.isActive,
    badge: p.badge,
    sortOrder: p.sortOrder,
    createdAt: p.createdAt ? p.createdAt.toISOString() : null,
  }));

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Packages"
        subtitle="Create the purchasable plans: price, staff seats and which features they unlock. Saved plans appear on the live pricing page."
      />
      {list.length === 0 ? (
        <EmptyState icon={PackageIcon} title="No packages yet" description="Create the first plan — it goes live on the pricing page immediately." />
      ) : (
        <PackagesTable rows={list} />
      )}
    </div>
  );
}
