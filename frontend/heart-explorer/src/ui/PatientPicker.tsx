import { openPatient } from "../state/session";
import { useExplorer } from "../state/store";

/** Choose which patient's heart to show, when the page has more than one. */
export function PatientPicker({ id, className }: { id: string; className?: string }) {
  const patients = useExplorer((state) => state.patients);
  const patient = useExplorer((state) => state.patient);
  const switching = useExplorer((state) => state.switching);
  if (patients.length < 2) return null;
  return (
    <select
      id={id}
      className={`patient-picker ${className ?? ""}`}
      aria-label="Patient"
      value={patient?.id}
      disabled={switching}
      onChange={(event) => {
        const chosen = patients.find((entry) => entry.id === event.target.value);
        if (chosen) void openPatient(chosen);
      }}
    >
      {patients.map((entry) => (
        <option key={entry.id} value={entry.id}>
          {entry.title} · {entry.phases > 1 ? "beating" : "one moment"}
        </option>
      ))}
    </select>
  );
}
