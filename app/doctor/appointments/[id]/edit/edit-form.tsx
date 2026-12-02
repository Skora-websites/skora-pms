"use client";

import { useActionState } from "react";
import { Save } from "lucide-react";
import { updateAppointment } from "../../actions";

type Patient = { id: number; name: string; phone: string | null };

const initialState = { error: null as string | null };

const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

export function EditAppointmentForm({
  appointment,
  patients,
}: {
  appointment: {
    id: number;
    patientId: number | null;
    patientString?: string | null;
    date: string;
    time: string;
    caseType: string;
    reason: string | null;
    remarks: string | null;
    intakeNotes: string | null;
    mobileNumber: string | null;
    bloodGroup: string | null;
    bp: string | null;
    weight: string | number | null;
    height: string | number | null;
  };
  patients: Patient[];
}) {
  const [state, formAction, pending] = useActionState(updateAppointment, initialState);

  return (
    <div className="mx-auto max-w-2xl">
      <form action={formAction} className="card space-y-5 p-6 md:p-8">
        <input type="hidden" name="appointment_id" value={appointment.id} />

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="patient_id" className="label">Patient</label>
            <select
              id="patient_id"
              name="patient_id"
              className="input"
              defaultValue={String(appointment.patientId ?? "")}
            >
              <option value="">Walk-in / unnamed</option>
              {patients.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}{p.phone ? ` (${p.phone})` : ""}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="patient_string" className="label">Walk-in name (if not in list)</label>
            <input
              id="patient_string"
              name="patient_string"
              defaultValue={appointment.patientString ?? ""}
              placeholder="Name for walk-in patient"
              className="input"
            />
          </div>
          <div>
            <label htmlFor="case_type" className="label">Visit type</label>
            <select id="case_type" name="case_type" className="input" defaultValue={appointment.caseType}>
              <option value="clinical_visit">Clinic visit</option>
              <option value="home_visit">Home visit</option>
              <option value="online_visit">Online visit</option>
              <option value="on_call_visit">On-call visit</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="date" className="label">Date</label>
            <input
              id="date"
              name="date"
              type="date"
              required
              defaultValue={appointment.date}
              className="input"
            />
          </div>
          <div>
            <label htmlFor="time" className="label">Time</label>
            <input
              id="time"
              name="time"
              type="time"
              required
              defaultValue={appointment.time.includes("AM") || appointment.time.includes("PM")
                ? to24h(appointment.time)
                : appointment.time}
              className="input"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4">
          <div>
            <label htmlFor="mobile_number" className="label">Mobile number</label>
            <input
              id="mobile_number"
              name="mobile_number"
              type="tel"
              defaultValue={appointment.mobileNumber ?? ""}
              className="input"
              placeholder="Optional"
            />
          </div>
          <div>
            <label htmlFor="blood_group" className="label">Blood group</label>
            <select id="blood_group" name="blood_group" className="input" defaultValue={appointment.bloodGroup ?? ""}>
              <option value="">Select...</option>
              {BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>{bg}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-4">
          <div>
            <label htmlFor="bp" className="label">BP</label>
            <input id="bp" name="bp" defaultValue={appointment.bp ?? ""} className="input" placeholder="120/80" />
          </div>
          <div>
            <label htmlFor="weight" className="label">Weight (kg)</label>
            <input id="weight" name="weight" type="number" step="0.1" min="0" defaultValue={appointment.weight ?? ""} className="input" />
          </div>
          <div>
            <label htmlFor="height" className="label">Height (cm)</label>
            <input id="height" name="height" type="number" step="0.1" min="0" defaultValue={appointment.height ?? ""} className="input" />
          </div>
        </div>

        <div>
          <label htmlFor="reason" className="label">Reason for visit</label>
          <textarea
            id="reason"
            name="reason"
            rows={2}
            defaultValue={appointment.reason ?? ""}
            className="input resize-none"
            placeholder="Briefly describe the concern..."
          />
        </div>

        <div>
          <label htmlFor="intake_notes" className="label">Intake notes</label>
          <textarea
            id="intake_notes"
            name="intake_notes"
            rows={2}
            defaultValue={appointment.intakeNotes ?? ""}
            className="input resize-none"
            placeholder="Symptoms, allergies, medications, etc."
          />
        </div>

        <div>
          <label htmlFor="remarks" className="label">Remarks</label>
          <textarea
            id="remarks"
            name="remarks"
            rows={2}
            defaultValue={appointment.remarks ?? ""}
            className="input resize-none"
            placeholder="Internal notes..."
          />
        </div>

        {state.error && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            {state.error}
          </p>
        )}

        <button
          type="submit"
          disabled={pending}
          className="btn-primary w-full !rounded-xl !py-3.5"
        >
          <Save className="h-4 w-4" />
          {pending ? "Saving..." : "Update appointment"}
        </button>
      </form>
    </div>
  );
}

function to24h(t: string): string {
  if (!t) return "";
  if (/^\d{2}:\d{2}(:\d{2})?$/.test(t)) return t.slice(0, 5);
  const m = t.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return t;
  let h = Number(m[1]);
  const min = m[2];
  const period = m[3].toUpperCase();
  if (period === "AM" && h === 12) h = 0;
  if (period === "PM" && h !== 12) h += 12;
  return `${String(h).padStart(2, "0")}:${min}`;
}
