import type { Metadata } from "next";
import { Building2 } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { listAllBusinesses, listBusinessRegistrations } from "@/lib/queries/admin";
import { PageHeader, EmptyState, StatusBadge } from "@/components/ui/dashboard-ui";
import { formatDate } from "@/lib/utils";
import { BusinessRowActions } from "./businesses-table";
import { RegistrationQueue } from "./registrations-table";
import { CreateOwnerForm } from "./create-owner-form";

export const metadata: Metadata = { title: "Businesses · Super Admin" };

export default async function SuperAdminBusinessesPage() {
  await requireRole(["super_admin"]);

  const rows = await listAllBusinesses();
  const registrations = await listBusinessRegistrations();

  return (
    <div>
      <PageHeader
        title="Businesses"
        subtitle="Organizations owned by business admins — deactivating a business hides its owner's admin views"
      />

      {registrations.length > 0 && <RegistrationQueue rows={registrations} />}

      <div className="mb-8">
        <CreateOwnerForm />
      </div>

      {rows.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="No businesses registered"
          description="Use the form above to onboard a business owner and their first clinic."
        />
      ) : (
        <div className="table-shell">
          <table className="data-table">
            <thead>
              <tr>
                <th>Business</th>
                <th>Owner</th>
                <th>Clinics</th>
                <th>Created</th>
                <th>Business status</th>
                <th>Owner status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.id}>
                  <td>
                    <p className="font-semibold text-ink">{b.name}</p>
                    <p className="text-xs text-slate-400">{b.email ?? b.slug}</p>
                  </td>
                  <td>
                    <p className="flex items-center gap-1.5 text-sm font-medium text-ink">
                      {b.ownerName}
                      {b.ownerIsDoctor && (
                        <span
                          title="This owner is also a doctor and is bookable at their clinic"
                          className="rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-700"
                        >
                          Doctor
                        </span>
                      )}
                    </p>
                    <p className="text-xs text-slate-400">{b.ownerEmail}</p>
                  </td>
                  <td className="text-slate-500">{Number(b.clinicCount)}</td>
                  <td className="text-slate-500">{formatDate(b.createdAt)}</td>
                  <td>
                    <StatusBadge status={b.isActive === false ? "inactive" : "active"} />
                  </td>
                  <td>
                    <StatusBadge status={b.ownerStatus ?? "active"} />
                  </td>
                  <td>
                    <BusinessRowActions
                      businessId={b.id}
                      ownerId={b.ownerId}
                      ownerStatus={b.ownerStatus ?? "active"}
                      isActive={b.isActive !== false}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
