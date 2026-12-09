"use client";

import { useActionState, useEffect, useState } from "react";
import { CalendarPlus, Clock, Loader2 } from "lucide-react";
import { createAppointment } from "../actions";
import { BookingHolidayHint } from "@/components/integrations/booking-holiday-hint";
import { BLOOD_GROUPS } from "@/lib/constants";
import { cn } from "@/lib/utils";

type Patient = { id: number; name: string; phone: string | null };
type DoctorOption = { id: number; name: string; salutation: string | null; qualification: string | null };

const initialState = { error: null as string | null };

/** Required-field label with the mandatory asterisk (booking audit §5.4). */
function Required({ label, htmlFor, hint }: { label: string; htmlFor: string; hint?: string }) {
  return (
    <label htmlFor={htmlFor} className="label">
      {label} <span aria-hidden="true" className="text-red-500">*</span>
      {hint && <span className="ml-1 text-xs font-normal text-slate-400">({hint})</span>}
    </label>
  );
}

export function BookAppointmentForm({
  patients,
  doctors = [],
  preselectedPatientId = null,
}: {
  patients: Patient[];
  doctors?: DoctorOption[];
  /** Patient pre-chosen by the "Book" button on the patient's page (?patient=). */
  preselectedPatientId?: number | null;
}) {
  const [state, formAction, pending] = useActionState(createAppointment, initialState);
  const today = new Date().toLocaleDateString("en-CA");

  // Consent was removed from the booking flow (booking audit §5.7): every
  // booking is created with status "pending" and consent is handled from the
  // appointment record afterwards, never during booking.

  // ── Available-slots picker (booking audit §5.2) ──────────────────────────
  // The same free-slot data the patient booking form uses: slots derive from
  // the doctor's real schedule minus booked appointments, so a picked slot
  // can never fail the server's "outside the schedule" check.
  const [doctorId, setDoctorId] = useState<string>(doctors[0]?.id ? String(doctors[0].id) : "");
  const [date, setDate] = useState(today);
  const [slots, setSlots] = useState<string[]>([]);
  const [slotMessage, setSlotMessage] = useState<string | null>(null);
  const [selectedSlot, setSelectedSlot] = useState("");
  const [fetchedKey, setFetchedKey] = useState("");
  const [localError, setLocalError] = useState("");

  const requestKey = doctorId && date ? `${doctorId}:${date}` : "";
  const loadingSlots = !!requestKey && fetchedKey !== requestKey;

  useEffect(() => {
    if (!requestKey) return;
    let cancelled = false;
    fetch(`/api/doctor/available-slots?doctor_id=${doctorId}&date=${date}`, { credentials: "include" })
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        setSlots(data.slots ?? []);
        const holidayNote = data.holiday ? ` Holiday: ${data.holiday.name} — emergency-only.` : "";
        setSlotMessage(data.message ? `${data.message}${holidayNote}` : holidayNote || null);
        setSelectedSlot("");
        setFetchedKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setSlotMessage("Could not load available slots.");
        setSlots([]);
        setSelectedSlot("");
        setFetchedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [requestKey, doctorId, date]);

  const submit = (fd: FormData) => {
    // Slots loaded but nothing picked — catch it before the server round-trip.
    if (!slotMessage && slots.length > 0 && !fd.get("time")) {
      setLocalError("Select a time slot.");
      return;
    }
    setLocalError("");
    formAction(fd);
  };

  return (
    <div className="card p-7">
      <form action={submit} className="space-y-5">
        {/* Receptionist books on behalf of a practice doctor; doctors book for
            themselves (no field submitted). */}
        {doctors.length > 0 && (
          <div>
            <Required label="Doctor" htmlFor="doctor_id" />
            <select
              id="doctor_id"
              name="doctor_id"
              className="input"
              value={doctorId}
              onChange={(e) => setDoctorId(e.target.value)}
            >
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.salutation && !d.name.startsWith(d.salutation) ? `${d.salutation} ` : ""}
                  {d.name}
                  {d.qualification ? ` — ${d.qualification}` : ""}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4">
          <div>
            <Required label="Patient" htmlFor="patient_id" hint="or walk-in name" />
            <select
              id="patient_id"
              name="patient_id"
              className="input"
              defaultValue={preselectedPatientId != null ? String(preselectedPatientId) : ""}
            >
              <option value="" disabled>Select patient...</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.phone ? `· ${p.phone}` : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="patient_string" className="label">
              Walk-in name <span aria-hidden="true" className="text-red-500">*</span>
            </label>
            <input
              id="patient_string"
              name="patient_string"
              placeholder="Walk-in patient name"
              className="input"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="date" className="label">
              Date <span aria-hidden="true" className="text-red-500">*</span>
            </label>
            <input
              id="date"
              name="date"
              type="date"
              required
              min={today}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="input"
            />
          </div>
        </div>

        {/* Available slots — free 30-minute windows from the doctor's real
            schedule, minus booked appointments. With no slot data (schedule
            not configured, fetch failure) the plain time input returns so
            booking is never blocked. The hidden input only exists when the
            chip picker is active — otherwise it would shadow the fallback
            input's value in the FormData. */}
        {slots.length > 0 && !slotMessage && <input type="hidden" name="time" value={selectedSlot} />}
        <div>
          <span className="label">
            Time <span aria-hidden="true" className="text-red-500">*</span>
          </span>
          {!requestKey || loadingSlots ? (
            <div className="flex items-center justify-center gap-2 rounded-xl bg-slate-50 px-4 py-6 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading available slots…
            </div>
          ) : slotMessage ? (
            <div>
              <p className="rounded-xl bg-amber-50 px-4 py-3 text-center text-sm text-amber-800">{slotMessage}</p>
              <label htmlFor="time" className="label mt-3 block">
                Time <span aria-hidden="true" className="text-red-500">*</span>
              </label>
              <input id="time" name="time" type="time" required className="input" />
            </div>
          ) : slots.length === 0 ? (
            <div>
              <div className="rounded-xl bg-slate-50 px-4 py-3 text-center">
                <p className="text-sm text-slate-400">No available slots for this date.</p>
                <button
                  type="button"
                  onClick={() => setFetchedKey("")}
                  className="mt-1 text-xs font-semibold text-brand-700 hover:text-brand-600"
                >
                  Refresh slots
                </button>
              </div>
              <label htmlFor="time" className="label mt-3 block">
                Time <span aria-hidden="true" className="text-red-500">*</span>
              </label>
              <input id="time" name="time" type="time" required className="input" />
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {slots.map((slot) => {
                const isSelected = selectedSlot === slot;
                // Convert display slot to 24h: "2:05 PM" → "14:05" (the
                // server normalizes either format).
                const m = slot.match(/^(\d{1,2}):(\d{2}) (AM|PM)$/);
                let h24 = slot;
                if (m) {
                  let h = Number(m[1]);
                  if (m[3] === "PM" && h !== 12) h += 12;
                  if (m[3] === "AM" && h === 12) h = 0;
                  h24 = `${String(h).padStart(2, "0")}:${m[2]}`;
                }
                return (
                  <button
                    key={slot}
                    type="button"
                    onClick={() => setSelectedSlot(h24)}
                    className={cn(
                      "flex items-center gap-1.5 rounded-xl border-2 px-4 py-2.5 text-sm font-semibold transition-colors",
                      isSelected
                        ? "border-accent-500 bg-accent-50 text-accent-800"
                        : "border-slate-200 text-slate-600 hover:border-slate-300"
                    )}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    {slot}
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <BookingHolidayHint />

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="case_type" className="label">Visit type</label>
            <select id="case_type" name="case_type" className="input" defaultValue="clinical_visit">
              <option value="clinical_visit">Clinical visit</option>
              <option value="home_visit">Home visit</option>
              <option value="online_visit">Online visit</option>
              <option value="on_call_visit">On-call visit</option>
            </select>
          </div>
          <div>
            <label htmlFor="blood_group" className="label">Blood group</label>
            <select id="blood_group" name="blood_group" className="input" defaultValue="">
              <option value="">Select...</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>{bg}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label htmlFor="bp" className="label">BP (e.g., 120/80)</label>
            <input
              id="bp"
              name="bp"
              placeholder="e.g., 120/80"
              className="input"
            />
          </div>
          <div>
            <label htmlFor="weight" className="label">Weight (kg)</label>
            <input
              id="weight"
              name="weight"
              type="number"
              step="0.1"
              min="0"
              max="500"
              placeholder="e.g., 70"
              className="input"
            />
          </div>
          <div>
            <label htmlFor="height" className="label">Height (cm)</label>
            <input
              id="height"
              name="height"
              type="number"
              step="0.1"
              min="0"
              max="300"
              placeholder="e.g., 170"
              className="input"
            />
          </div>
        </div>

        <div>
          <label htmlFor="mobile_number" className="label">Mobile number (for WhatsApp notifications)</label>
          <input
            id="mobile_number"
            name="mobile_number"
            type="tel"
            placeholder="e.g., 9876543210"
            className="input"
          />
        </div>

        <div>
          <label htmlFor="payment_method" className="label">Payment method</label>
          <select id="payment_method" name="payment_method" className="input" defaultValue="pending">
            <option value="pending">Pending — collect at the desk</option>
            <option value="upi">UPI</option>
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="netbanking">Net banking</option>
            <option value="vendor">Pay to Vendor</option>
          </select>
          <p className="mt-1 text-xs text-slate-400">
            “Pay to Vendor” records that the patient settles directly with the vendor —
            the clinic records no income for it.
          </p>
        </div>

        <div>
          <label htmlFor="remarks" className="label">Remarks for receptionist</label>
          <textarea
            id="remarks"
            name="remarks"
            rows={3}
            placeholder="Remarks for receptionist..."
            className="input"
          />
        </div>

        <div>
          <label htmlFor="reason" className="label">Reason for visit</label>
          <textarea
            id="reason"
            name="reason"
            rows={2}
            placeholder="Chief complaint / reason for visit..."
            className="input"
          />
        </div>

        <div>
          <label htmlFor="intake_notes" className="label">Intake notes</label>
          <textarea
            id="intake_notes"
            name="intake_notes"
            rows={2}
            placeholder="Allergies, prior meds, pre-check vitals..."
            className="input"
          />
        </div>

        {(state.error || localError) && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {localError || state.error}
          </p>
        )}

        <button
          type="submit"
          disabled={pending}
          className="btn-primary w-full !rounded-xl !py-3.5"
        >
          <CalendarPlus className="h-4 w-4" />
          {pending ? "Booking..." : "Book appointment"}
        </button>
      </form>
    </div>
  );
}
