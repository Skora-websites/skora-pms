import type { Metadata } from "next";
import Link from "next/link";
import { requireAdminTier } from "@/lib/auth/guard";
import { getBusinessScope } from "@/lib/auth/scope";
import { PageHeader } from "@/components/ui/dashboard-ui";
import { MedicineCatalogManager } from "./manager";

export const metadata: Metadata = { title: "Shop · Live Catalog Manager · Business" };

/**
 * Full-CRUD medicine catalogue over the SHARED /api/v1 layer — the same
 * entity, rows and API the mobile app's Medicines browser reads. Server
 * component only runs the tier guard; every data operation happens in the
 * client component through `lib/crud/web-client.ts` (create / update /
 * delete / search), with live SSE updates when the mobile app (or another
 * web session) changes a medicine.
 */
export default async function AdminShopManagePage() {
  await requireAdminTier("/admin/shop");
  await getBusinessScope(); // tier guard parity with /admin/shop

  return (
    <div>
      <PageHeader
        title="Medicine Catalog — Live"
        subtitle="Full CRUD on the shared API. Changes from the mobile app appear here in real time."
      />
      <div className="mb-4">
        <Link href="/admin/shop" className="text-sm text-slate-500 hover:text-slate-700">
          ← Read-only inventory view
        </Link>
      </div>
      <MedicineCatalogManager />
    </div>
  );
}
