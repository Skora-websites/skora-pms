import { redirect } from "next/navigation";
import { getCurrentUser, homePathForRole } from "@/lib/auth/user";

/**
 * `/consultation` (singular) has no page — the panels live at
 * `/admin/consultations`, `/doctor/consultations` and `/receptionist/
 * consultations`. The singular URL reached the app from stale bookmarks or
 * links outside this codebase (live-site audit round 3, item 3) and 404'd;
 * bounce visitors to the consultations list for their own tier instead.
 */
export default async function LegacyConsultationRedirect() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  switch (user.role) {
    case "admin":
    case "manager":
      redirect("/admin/consultations");
      break;
    case "doctor":
      redirect("/doctor/consultations");
      break;
    case "receptionist":
      redirect("/receptionist/consultations");
      break;
    default:
      redirect(homePathForRole(user.role));
  }
}
