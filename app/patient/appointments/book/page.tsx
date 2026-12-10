import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireRole } from "@/lib/auth/guard";
import { getAvailableDoctors } from "@/lib/queries/patient";
import { PageHeader } from "@/components/ui/dashboard-ui";
import { doctorDisplayName } from "@/lib/utils";
import { BookAppointmentForm } from "./book-form";

export const metadata: Metadata = { title: "Book Appointment · Patient" };
export const dynamic = "force-dynamic";

/**
 * Patient booking (patient dashboard audit §4.1/§4.2): the form always opens
 * for ONE doctor, reached from Find a Doctor. Without a valid ?doctor=<id>
 * the patient is sent back to Find a Doctor — there is no doctor-picker here
 * and no other doctor's name is ever shown.
 */
export default async function PatientBookAppointmentPage({
  searchParams,
}: {
  searchParams: Promise<{ doctor?: string }>;
}) {
  await requireRole(["patient"]);
  const { doctor: doctorParam } = await searchParams;
  const doctorId = Number(doctorParam);
  if (!doctorParam || !Number.isInteger(doctorId) || doctorId <= 0) {
    redirect("/patient/find-doctor");
  }

  const doctors = await getAvailableDoctors();
  const doctor = doctors.find((d) => d.id === doctorId);
  if (!doctor) {
    // Not a bookable doctor (inactive, removed, or wrong id) — back to search.
    redirect("/patient/find-doctor");
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Book an appointment"
        subtitle={`With ${doctorDisplayName(doctor.salutation, doctor.name)} — pick a date and an available time slot`}
      />
      <BookAppointmentForm doctor={doctor} />
    </div>
  );
}
