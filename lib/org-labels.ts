import type { OrgUnitKind } from "@lib/db/types";

// „Organisation & Portfolio" ist englisch — eigene
// Beschriftungen, ORG_UNIT_KIND_LABELS bleibt für die übrigen (deutschen) Seiten.
export const KIND_LABELS_EN: Record<OrgUnitKind, string> = {
  manager: "Manager (GP)",
  fund: "Fund",
  company: "Company",
  business_unit: "Business unit",
  site: "Site",
};
