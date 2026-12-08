import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/guard";
import { getCurrentUser, getUserPermissions } from "@/lib/auth/user";
import { EmptyState } from "@/components/ui/dashboard-ui";
import { ShieldAlert } from "lucide-react";

export const metadata: Metadata = { title: "No access · Clinic" };

/**
 * Where a module-less doctor or receptionist lands (redirect-loop fix).
 *
 * The doctor layout's loop-escape used to send a permission-less receptionist
 * back to "/receptionist" — the very URL they came from — so the browser
 * looped forever (ERR_TOO_MANY_REDIRECTS, reported as a "white screen"). An
 * in-panel explanation is the honest answer, mirroring /admin/no-access.
 *
 * The route maps to no module permission (doctorPermissionForPath returns
 * null for it), so the layout's module guard cannot bounce the visitor here
 * a second time.
 */
export default async function DoctorNoAccessPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "doctor" && user.role !== "receptionist") {
    redirect("/login");
  }
  await requireRole(["doctor", "receptionist"]);

  // Anyone who DOES hold a module belongs on their dashboard, not here.
  const perms = await getUserPermissions(user.id);
  if (perms.size > 0) {
    redirect(user.role === "receptionist" ? "/receptionist" : "/doctor");
  }

  return (
    <EmptyState
      icon={ShieldAlert}
      title="No modules yet"
      description="Your account has not been granted any dashboard modules yet. Ask the clinic owner to assign the modules you need — then this dashboard becomes available."
    />
  );
}
