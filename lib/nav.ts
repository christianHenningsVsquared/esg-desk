// Navigation. Nur Einträge, hinter denen eine gebaute Route steht.
//
// Vorher stand hier eine Registry aller 20 Module aus docs/SPEC.md, die auch
// die ungebauten ausgegraut anzeigte. Als Baustandsanzeige war das nützlich,
// als Menü war es Ballast: ein Eintrag, der nichts tut, ist kein Menüpunkt.
// Was noch fehlt, steht in docs/ROADMAP.md — dort gehört es hin.

export type NavItem = {
  href: string;
  label: string;
  /** Englische Beschriftung — nur für Einträge, die Portfoliounternehmen sehen (lib/i18n.ts). */
  labelEn?: string;
  /** Abschnitt aus docs/SPEC.md — hält Oberfläche und Spezifikation verknüpft. */
  spec: string;
  /** Ab dieser Rolle sinnvoll; darunter wird der Eintrag ausgeblendet. */
  minRole?: "admin";
  /** Zusätzlich für diese Rollen trotz minRole (Audit log: Auditor). */
  alsoFor?: "auditor"[];
  /**
   * Nur für das eigene Team, nicht für Portfoliounternehmen (external_contributor).
   * Eigenes Flag statt minRole, weil die Rangfolge hier nicht trägt:
   * external_contributor steht über viewer/auditor, soll aber weniger sehen.
   */
  internal?: boolean;
  /** Nur für Portfoliokontakte (external_contributor) — das VC-Team pflegt Kontakte unter „Organisation". */
  externalOnly?: boolean;
  /** Nur für Firmen-Admins (Portfoliokontakt mit Firmenrolle „admin"). */
  companyAdminOnly?: boolean;
  /** Für Firmen-Editoren ausgeblendet (sie arbeiten nur in „My tasks"). */
  hideForCompanyEditors?: boolean;
  /** ESG-Daten — nicht für den Betreiber (owner ohne Mandant), der nur die Plattform verwaltet. */
  hideForOperator?: boolean;
  /** Nur für den Betreiber (Investors anlegen, 2026-10-09). */
  operatorOnly?: boolean;
  /** Nur in der lokalen Demo (lib/local-demo.ts) — dort ist die Route gebaut, sonst 404. */
  localOnly?: boolean;
};

export type NavGroup = { label: string; labelEn?: string; items: NavItem[] };

export const NAV: NavGroup[] = [
  {
    // Ganz oben: alles rund um die Erhebung. Die VC-Seite ist englisch;
    // Portfoliokontakte sehen in derselben Gruppe ihre eigenen Einträge (ESG survey, My tasks …).
    // Einträge mit gleicher Adresse stehen doppelt da – je Seite einer, damit Name und Reihenfolge
    // für VC und Firma unabhängig sind.
    label: "Collect",
    labelEn: "Collect",
    items: [
      // Firmenseite
      { href: "/portal", label: "ESG survey", labelEn: "ESG survey", spec: "2.2", externalOnly: true, hideForCompanyEditors: true },
      { href: "/tasks", label: "My tasks", labelEn: "My tasks", spec: "2.15", externalOnly: true },
      // Firmen-Admins: zurückgewiesene Antworten als neue offene Punkte, Freigegebenes gesammelt.
      { href: "/review", label: "Review", labelEn: "Review", spec: "2.15", externalOnly: true, companyAdminOnly: true },
      { href: "/team", label: "Team", labelEn: "Team", spec: "2.19", externalOnly: true, companyAdminOnly: true },
      { href: "/assignments", label: "Assignments", labelEn: "Assignments", spec: "2.19", externalOnly: true, companyAdminOnly: true },
      // Antworten aus einem anderen Tool (Invest-Europe-Mappe oder MRF-CSV), 2026-10-09.
      { href: "/import", label: "Import", labelEn: "Import", spec: "2.18", externalOnly: true, companyAdminOnly: true },
      // Eigene Antworten als Invest-Europe-Mappe oder MRF, um sie bei anderen Investoren/Plattformen hochzuladen.
      { href: "/export", label: "Export", labelEn: "Export", spec: "2.18", externalOnly: true, companyAdminOnly: true },
      // VC-Seite. „New campaign“ (früher „New survey“) stand vorher als grüner Knopf über dem Menü (2026-10-09: zu prominent).
      // Anlegen ist Admin-Sache (Rollen 2026-10-09).
      { internal: true, href: "/new", label: "New campaign", spec: "2.2", minRole: "admin", hideForOperator: true },
      { internal: true, href: "/requests", label: "Campaigns", spec: "2.2", minRole: "admin", hideForOperator: true },
      // Für das VC-Team ist „Aufgaben“ die Prüfliste eingereichter Antworten.
      { internal: true, href: "/tasks", label: "Review queue", spec: "2.15", hideForOperator: true },
      // Vorschau des Fragebogens als Portfoliofirma (TODO 35, vorher „KPI-Eingabe“).
      { internal: true, href: "/portal", label: "Company preview", spec: "2.2", hideForOperator: true },
    ],
  },
  {
    // Eigene Eingabe des VC-Teams (Fondsebene, GP-Ebene).
    label: "Fund & GP",
    items: [{ internal: true, href: "/survey", label: "Fund & GP survey", spec: "2.2", hideForOperator: true }],
  },
  {
    label: "Structure",
    items: [
      // Aufgeteilt: Stammdaten · Beteiligungen mit Quote/Scope · Mitglieder und Rechte.
      // Betreiber: legt nur Investoren an — Organisation ist Sache der VCs.
      { internal: true, href: "/investors", label: "Investors", spec: "2.1", operatorOnly: true },
      { internal: true, href: "/org", label: "Organisation", spec: "2.1", hideForOperator: true },
      { internal: true, href: "/portfolio", label: "Portfolio & Scope", spec: "2.1", hideForOperator: true },
      { internal: true, href: "/access", label: "Team & Access", spec: "2.19", minRole: "admin" },
      // Rahmenwerke und Metriken auf einer Seite (Umschalter oben rechts), 2026-10-08.
      { internal: true, href: "/frameworks", label: "Frameworks & metrics", spec: "2.7" },
      // Perioden legt man einmal an – Stammdaten, kein laufendes Erheben.
      { internal: true, href: "/periods", label: "Reporting periods", spec: "2.2", minRole: "admin", hideForOperator: true },
    ],
  },
  {
    label: "Report",
    items: [
      { internal: true, href: "/reports", label: "Reports", spec: "2.8", hideForOperator: true },
      // SFDR-PAI-Erklärung je Fonds aus Portfolio & Scope und freigegebenen Firmendaten (TODO 36).
      { internal: true, href: "/pai", label: "PAI statement", spec: "2.8", hideForOperator: true },
    ],
  },
  {
    // Protokolle in eigenem Abschnitt.
    label: "Logs",
    items: [
      { internal: true, href: "/audit", label: "Audit log", spec: "2.17", minRole: "admin", alsoFor: ["auditor"] },
      // Alle Mails der App: verschickt bzw. wartend, solange kein Mail-Anbieter angeschlossen ist (TODO 16).
      { internal: true, href: "/emails", label: "Email log", spec: "2.16", minRole: "admin" },
    ],
  },
  {
    label: "Local demo (to be deleted)",
    items: [
      { href: "/demo", label: "Update & reset", spec: "lokal", minRole: "admin", localOnly: true },
      { href: "/demo/logins", label: "Create login", spec: "lokal", minRole: "admin", localOnly: true },
    ],
  },
];
