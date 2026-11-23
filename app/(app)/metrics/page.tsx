import { redirect } from "next/navigation";

/** Die Metrik-Bibliothek ist eine Ansicht von „Frameworks & metrics". */
export default function MetricsRedirect() {
  redirect("/frameworks?view=metrics");
}
