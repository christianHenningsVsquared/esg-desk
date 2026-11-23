import type { ReactNode } from "react";

import { BRAND_CONFIG, type BrandConfigBase, type BrandFeatureMeta } from "./brand-config";

export type BrandFeature = BrandFeatureMeta & { icon: ReactNode };

export type BrandConfig = Omit<BrandConfigBase, "features"> & {
  features: BrandFeature[];
  logo: ReactNode;
};

const iconProps = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: "2",
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  className: "w-4 h-4",
  "aria-hidden": true,
};

// Fund → company → site: the org tree that everything else hangs off.
const TreeIcon = (
  <svg {...iconProps}>
    <rect x="9" y="2" width="6" height="5" rx="1" />
    <rect x="2" y="17" width="6" height="5" rx="1" />
    <rect x="16" y="17" width="6" height="5" rx="1" />
    <path d="M12 7v4M5 17v-2h14v2" />
  </svg>
);

// One dataset fanning out into several framework outputs.
const FanOutIcon = (
  <svg {...iconProps}>
    <circle cx="5" cy="12" r="2.5" />
    <circle cx="19" cy="5" r="2" />
    <circle cx="19" cy="12" r="2" />
    <circle cx="19" cy="19" r="2" />
    <path d="M7.5 12h9.5M7 11l10-5.5M7 13l10 5.5" />
  </svg>
);

// Evidence attached to a value.
const EvidenceIcon = (
  <svg {...iconProps}>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 14l2 2 4-4" />
  </svg>
);

// Neutrales Zeichen (Blatt) — kein Markenlogo; eine Marke tauscht diese Datei aus.
const NeutralLogo = (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className="w-5 h-5"
    aria-hidden
  >
    <path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" />
    <path d="M5 19l7-7" />
  </svg>
);

const ICONS = [TreeIcon, FanOutIcon, EvidenceIcon];

export const BRAND: BrandConfig = {
  ...BRAND_CONFIG,
  features: BRAND_CONFIG.features.map((f, i) => ({ ...f, icon: ICONS[i] ?? TreeIcon })),
  logo: NeutralLogo,
};
