import Link from "next/link";

import { savePortalAction } from "./actions";
import { PageHeader } from "@components/layout/app-shell";
import { DbErrorNotice } from "@components/layout/schema-notice";
import { Badge, type BadgeTone } from "@components/ui/badge";
import { Button } from "@components/ui/button";
import { Card, CardBody, CardHeader, EmptyState } from "@components/ui/card";
import { Input, Select, Textarea } from "@components/ui/field";
import { CurrencyUnitSync } from "@components/ui/currency-unit-sync";
import { CalculatedValue } from "@components/ui/calculated-value";
import { ConditionalQuestions } from "@components/ui/conditional-questions";
import { LinkSwitches } from "@components/ui/link-switches";
import { LinkedValue } from "@components/ui/linked-value";
import { SumChecks } from "@components/ui/sum-checks";
import { DEVIATION_THRESHOLD, SHOW_IN_MILLIONS, SUM_CHECKS, VALUE_CHECKS, checkKeys, percentChecks, type ValueCheck } from "@lib/plausibility";
import { ValueChecks } from "@components/ui/value-checks";
import { MillionsHint } from "@components/ui/millions-hint";
import { AutoSubmitSelect } from "@components/ui/auto-submit-select";
import { AutoSave } from "@components/ui/auto-save";
import { HelpToggles } from "@components/ui/help-toggles";
import { NotAvailableToggle } from "@components/ui/not-available-toggle";
import { NumberNormalizer } from "@components/ui/number-normalizer";
import { RequiredNotes } from "@components/ui/required-notes";
import { CHECK_GROUPS, CHECK_LISTS, HIDE_SECTION_WHEN_OFF, NOTE_REQUIRED_IF_POSITIVE, isOtherSpecify } from "@lib/conditional";
import { CheckDropdown } from "@components/ui/check-dropdown";
import { EvidenceList } from "@components/ui/evidence-list";
import { listEvidence } from "@lib/db/evidence";
import { SectionMemory } from "@components/ui/section-memory";
import { Notice } from "@components/ui/notice";
import { redirect } from "next/navigation";

import { canSubmitSurvey, companyMembership, taskDoneAt } from "@lib/auth/company";
import { getSession, hasMinRole, isOperator, isTeamRole } from "@lib/auth/session";
import { draftMetricIds, findOwnOrgUnit, listOwnSurveyUnits, listPortalUnits, loadPortal, type PortalFund, type PortalMirror, type PortalPeriod, type PortalQuestion, type PreviewState } from "@lib/db/portal";
import { listFunds, listHoldings } from "@lib/db/holdings";
import { houseManagerIds, listHouseParents } from "@lib/db/org-units";
import { correctedValue, formatValue, type TypedValue } from "@lib/db/values";
import { userNames } from "@lib/db/members";
import { listReviewsForUnit } from "@lib/db/values";
import type { ValueReviewRow } from "@lib/db/types";
import { PC_TIER_LABELS, type ValueStatus } from "@lib/db/types";
import { localeFor, type Locale } from "@lib/i18n";
import { PREFILL_UNIT_NAME, prefillsInput } from "@lib/carry-forward";
import { surveyCalc } from "@lib/survey-calc";
import { masterPrefill } from "@lib/company-id";
import { choiceLabel } from "@lib/choice-labels";
import { CURRENCY_METRIC, CURRENCY_TOKEN } from "@lib/currency";
import { formulaSigns, parseFormula, type Formula } from "@lib/formula";
import { formatNumber } from "@lib/number";
import { isNotAvailable, notAvailableAllowed, notAvailableNeedsReason } from "@lib/not-available";
import { noteKind, notePlaceholder } from "@lib/note-kind";

export const dynamic = "force-dynamic";

// Company preview: Stand je Antwort aus Sicht des eigenen Mandanten.
const PREVIEW_STATES: Record<PreviewState, { label: string; tone: BadgeTone }> = {
  open: { label: "Open", tone: "muted" },
  progress: { label: "In progress", tone: "amber" },
  received: { label: "Received", tone: "blue" },
  again: { label: "Received again", tone: "blue" },
  approved: { label: "Approved", tone: "green" },
  corrected: { label: "Approved with correction", tone: "green" },
  returned: { label: "Returned", tone: "red" },
};

const STATUS_TONES: Record<ValueStatus, BadgeTone> = {
  draft: "muted",
  submitted: "blue",
  in_review: "blue",
  approved: "green",
  rejected: "red",
};

// Alle Texte der Seite in beiden Sprachen (lib/i18n.ts). Portfoliounternehmen
// bekommen Englisch, interne Rollen Deutsch — auch in der Vorschau „Ansicht als".
const TEXT = {
  de: {
    status: { draft: "offen", submitted: "eingereicht", in_review: "in Prüfung", approved: "freigegeben", rejected: "zurückgewiesen" } as Record<ValueStatus, string>,
    title: "KPI-Eingabe",
    survey: "ESG-Erhebung",
    noUnitTitle: "Keine Einheit zugeordnet",
    noUnitBody: "Für diese Anmeldung ist keine Org-Einheit hinterlegt. Ein Portfoliounternehmen bekommt seine Einheit über eine Mitgliedschaft — anzulegen unter Organisation & Portfolio.",
    viewAs: "Ansicht als",
    fundPrefix: "Fonds: ",
    previewTitle: "Vorschau",
    previewBody: (name: string) => `Du siehst den Fragebogen so, wie ${name} ihn sieht — nur lesen. Korrigieren für eure Berichte: „correct“ in der Review queue; gilt nur für euren Mandanten.`,
    notSaved: "Nicht gespeichert",
    submitted: "Antworten eingereicht",
    saved: "Antworten gespeichert",
    skipped: (n: string) => ` · ${n} leer gelassen oder bereits freigegeben`,
    also: (n: string) => ` · gilt zugleich für ${n} gleichlautende Anfragen weiterer Fonds`,
    adminSubmits: "Eingereicht wird vom Firmen-Admin.",
    myTasks: "Meine Aufgaben",
    vcTitle: "Fund & GP survey",
    vcSwitch: "Respond as",
    gpPrefix: "GP: ",
    gpSurvey: "GP-level survey",
    fundSurvey: "Fund-level survey",
    vcNoUnitTitle: "No fund or GP survey open",
    vcNoUnitBody: "As soon as a campaign asks a fund (fund level) or the manager (GP level), it appears here.",
    markDone: "Als erledigt melden",
    markDoneHint: "Meldet deinen Teil als fertig. Eingereicht wird vom Firmen-Admin.",
    doneBadge: "erledigt",
    doneNotice: "Dein Teil ist als erledigt gemeldet. Ändert sich eine Antwort, ist er wieder offen.",
    nothingAssignedTitle: "Noch keine Fragen zugewiesen",
    nothingAssignedBody: "Dein Firmen-Admin weist dir Fragen zu – danach erscheinen sie hier.",
    nothingAssignedAdminBody: "Dir oder deiner Abteilung ist nichts zugewiesen. Unter „ESG survey“ kannst du alles beantworten – oder unter „Assignments“ Fragen verteilen.",
    noSurveyTitle: "Keine offene Erhebung",
    noSurveyEmpty: "Zurzeit ist nichts zu beantworten",
    noSurveyBody: (name: string) => `Sobald eine Erhebung für ${name} geöffnet wird, erscheinen die Fragen hier — gruppiert nach der Gliederung des Rahmenwerks.`,
    openPeriods: "Offene Perioden",
    allQuestions: "Alle Fragen",
    byAllFunds: "Von allen Fonds",
    singleFunds: "Nur einzelne Fonds",
    requestedBy: (names: string[]) => (names.length === 1 ? `angefragt von ${names[0]}` : `angefragt von ${names.length} Fonds: ${names.join(", ")}`),
    due: (d: string) => `Frist ${d}`,
    answered: (a: number, t: number) => `${a} von ${t} beantwortet`,
    nApproved: (n: number) => `${n} freigegeben`,
    nRejected: (n: number) => `${n} zurückgewiesen`,
    onceNote: "Jede Frage steht hier nur einmal. Stellen mehrere Fonds dieselbe Frage, gilt die Antwort für alle. ",
    extraNote: (n: number) => `${n} Fragen stellen nicht alle Fonds — sie sind mit dem Namen des Fonds markiert.`,
    allSame: "Alle Fonds stellen dieselben Fragen.",
    onlyThisFund: (n: number) => ` · davon ${n} nur für diesen Fonds`,
    rejectedHint: "Zurückgewiesene Antworten stehen unten rot markiert — korrigieren und im Reiter „Review“ erneut einreichen.",
    filterLabel: "Fragen filtern",
    noFilterTitle: "Keine Fragen in diesem Filter",
    noFilterBody: "Filter oben zurücksetzen.",
    unassigned: "Ohne Zuordnung",
    nOpen: (n: number) => `${n} offen`,
    complete: "vollständig",
    footerNote: "Speichert alle Abschnitte als Entwurf. Eingereicht wird oben mit „Erhebung einreichen“.",
    saveDraft: "Speichern",
    submitSurvey: "Erhebung einreichen",
    savedNotice: (n: string) => `${n} Antworten gespeichert (Entwurf).`,
    submittedNotice: (n: string) => `Erhebung eingereicht — ${n} Antworten gehen jetzt an die Prüfung.`,
    missingNotice: (n: string) => `${n} Pflichtfragen ohne Antwort. Die erste ist unten markiert — beantworten oder „Nicht verfügbar“ wählen.`,
    missingRow: "Antwort fehlt",
    statusSubmitted: "Eingereicht",
    statusInProgress: "In Bearbeitung",
    changedAfterSubmit: (n: number) => `${n} Antworten nach dem Einreichen geändert — bitte erneut einreichen.`,
    naLabel: "Nicht verfügbar / nicht zutreffend",
    naShort: "N/A",
    naReason: "Warum nicht verfügbar? (Pflicht)",
    statusSaved: "gespeichert",
    confirmTitle: "Alle Fragen sind beantwortet — jetzt einreichen?",
    confirmBody: "Nach dem Einreichen prüfen die anfragenden Investoren die Antworten. Korrigieren kannst du weiterhin — jede Korrektur geht erneut an die Prüfung.",
    confirmYes: "Ja, Erhebung einreichen",
    confirmNo: "Abbrechen",
    missingList: (n: number) => `Offene Fragen anzeigen (${n})`,
    autosaveIdle: "Änderungen werden automatisch gespeichert",
    autosaveDirty: "Ungespeicherte Änderungen …",
    autosaveSaving: "Speichert …",
    autosaveSaved: (t: string) => `Automatisch gespeichert ${t}`,
    autosaveFailed: (m: string) => `Nicht gespeichert: ${m}`,
    leaveWarning: "Es gibt ungespeicherte Änderungen.",
    notSubmittedTitle: "Noch nicht eingereicht",
    notDoneTitle: "Noch nicht als erledigt gemeldet",
    answeredBy: (name: string | null, at: string) => (name ? `Beantwortet von ${name} · ${at}` : `Beantwortet · ${at}`),
    calculatedAt: (at: string) => `Berechnet · ${at}`,
    assignedTo: (who: string) => `Zugewiesen an ${who}`,
    allFunds: "alle Fonds",
    only: (names: string) => `nur ${names}`,
    notApplicableBadge: "entfällt",
    notApplicable: (code: string) => `Entfällt, weil ${code} mit Nein beantwortet ist.`,
    notApplicableYes: (code: string) => `Entfällt, weil ${code} mit Ja beantwortet ist.`,
    notApplicableZero: (code: string) => `Entfällt, weil bei ${code} 0 angegeben ist.`,
    notApplicableChoice: (code: string) => `Entfällt wegen der Antwort bei ${code}.`,
    pendingReview: "noch ungeprüft",
    review: "Review",
    reviewReturned: "Zurückgewiesen — bitte korrigieren",
    reviewReturnedHint: "Antwort korrigieren oder im Kommentar erläutern, dann erneut einreichen. Die Investoren prüfen die neue Version.",
    reviewNoReturned: "Nichts zurückgewiesen",
    reviewNoReturnedBody: "Sobald ein Investor eine Antwort zurückweist, steht sie hier als offener Punkt.",
    resubmit: "Korrekturen einreichen",
    resubmittedNotice: (n: string) => `${n} Korrekturen eingereicht — die Investoren prüfen sie erneut.`,
    reviewWaiting: "Wartet auf Prüfung",
    reviewApproved: "Freigegeben",
    // Freigeben mit Korrektur (2026-10-09): Investor übernimmt einen eigenen Wert.
    correctedTo: (v: string) => `korrigiert auf ${v}`,
    reviewNothing: "Keine Antworten",
    reviewAllInvestors: "Alle Investoren",
    reviewPending: "offen",
    reviewChanged: "nach dem Einreichen geändert",
    reviewNotSubmitted: "Noch nichts eingereicht — die Prüfung beginnt nach „Erhebung einreichen“.",
    noAnswer: "— keine Angabe —",
    noneOfThese: "Nichts davon",
    noteFor: (label: string) => `Kommentar zu ${label} (optional)`,
    yes: "Ja",
    no: "Nein",
    carry: (s: string) => `Vorjahr: ${s} — vorbelegt. Bitte prüfen, nicht durchwinken.`,
    previous: (s: string) => `Vorjahr: ${s}`,
    helpToggle: "Ausfüllhilfe",
    helpCalc: "So wird gerechnet",
    noteRequired: "Bitte erläutern (Pflicht)",
    currencyUnset: "(Währung lt. 0.1.12)",
    paiGroup: "SFDR – Principal Adverse Impacts",
    calculated: "wird berechnet",
    calcMissing: (where: CalcWhere) =>
      `wird aus den Angaben ${where === "above" ? "oben" : where === "below" ? "unten" : "oben und unten"} berechnet`,
    calcPartial: "vorläufig – {filled} von {total} Angaben", // Platzhalter füllt CalculatedValue
    calcExcludes: "ohne {codes} (nicht verfügbar / entfällt)",
    calcNotAvailable: "n/a – keine der Angaben verfügbar",
    copyMissing: (code: string) => `wird aus ${code} übernommen`,
    copyFrom: (code: string) => `aus ${code}`,
    linkedFrom: (code: string) => `aus ${code} ↑`,
    linkedEmpty: "oben noch nicht beantwortet",
    linkedBadge: "verknüpft",
    sumCheck: {
      "sector-energy": "Energieverbrauch der Sektoren zusammen {sum} kWh – mehr als der Gesamtverbrauch in 2.4.1 ({total} kWh).",
      "sector-revenue": "Umsätze der Sektoren zusammen {sum} – mehr als der Jahresumsatz in 0.1.9 ({total}).",
      "nonrenewable-sources": "Aufschlüsselung nach Quellen zusammen {sum} kWh – mehr als der nicht erneuerbare Verbrauch in PAI 5.2 ({total} kWh).",
      "board-under-represented": "Mitglieder aus unterrepräsentierten Gruppen ({sum}) – mehr als das Board insgesamt ({total}).",
      "board-independent": "Unabhängige Mitglieder ({sum}) – mehr als das Board insgesamt ({total}).",
    },
    calcNegative: "Teilwerte größer als der Gesamtwert",
    helpDefinition: "Definition",
    helpLinks: "Mehr dazu",
  },
  en: {
    status: { draft: "open", submitted: "submitted", in_review: "in review", approved: "approved", rejected: "returned" } as Record<ValueStatus, string>,
    title: "Data entry",
    survey: "ESG survey",
    noUnitTitle: "No company assigned",
    noUnitBody: "This login is not linked to a company yet. Please contact your fund manager.",
    viewAs: "View as",
    fundPrefix: "Fund: ",
    previewTitle: "Preview",
    previewBody: (name: string) => `You see the survey as ${name} sees it — read only. To fix an answer for your reports, use “correct” in the Review queue; it counts for your management company only.`,
    notSaved: "Not saved",
    submitted: "answers submitted",
    saved: "answers saved",
    skipped: (n: string) => ` · ${n} left empty or already approved`,
    also: (n: string) => ` · also applies to ${n} identical requests from other funds`,
    adminSubmits: "Your admin submits the survey.",
    myTasks: "My tasks",
    vcTitle: "Fund & GP survey",
    vcSwitch: "Respond as",
    gpPrefix: "GP: ",
    gpSurvey: "GP-level survey",
    fundSurvey: "Fund-level survey",
    vcNoUnitTitle: "No fund or GP survey open",
    vcNoUnitBody: "As soon as a campaign asks a fund (fund level) or the manager (GP level), it appears here.",
    markDone: "Mark as done",
    markDoneHint: "Tells your admin your part is finished. Your admin submits the survey.",
    doneBadge: "done",
    doneNotice: "Your part is marked as done. Changing an answer reopens it.",
    nothingAssignedTitle: "No questions assigned to you yet",
    nothingAssignedBody: "Your company admin assigns questions to you – they will appear here.",
    nothingAssignedAdminBody: "Nothing is assigned to you or your department. You can answer everything under “ESG survey” – or assign questions under “Assignments”.",
    noSurveyTitle: "No open survey",
    noSurveyEmpty: "Nothing to answer right now",
    noSurveyBody: (name: string) => `As soon as a survey is opened for ${name}, the questions appear here — grouped by the structure of the framework.`,
    openPeriods: "Open periods",
    allQuestions: "All questions",
    byAllFunds: "Asked by all funds",
    singleFunds: "Fund-specific only",
    requestedBy: (names: string[]) => (names.length === 1 ? `requested by ${names[0]}` : `requested by ${names.length} funds: ${names.join(", ")}`),
    due: (d: string) => `Due ${d}`,
    answered: (a: number, t: number) => `${a} of ${t} answered`,
    nApproved: (n: number) => `${n} approved`,
    nRejected: (n: number) => `${n} returned`,
    onceNote: "Each question appears only once. If several funds ask the same question, your answer applies to all of them. ",
    extraNote: (n: number) => `${n} questions are not asked by every fund — they are marked with the fund's name.`,
    allSame: "All funds ask the same questions.",
    onlyThisFund: (n: number) => ` · ${n} of them only for this fund`,
    rejectedHint: "Returned answers are marked red below — correct them and resubmit them in the Review tab.",
    filterLabel: "Filter questions",
    noFilterTitle: "No questions in this filter",
    noFilterBody: "Reset the filter above.",
    unassigned: "Unassigned",
    nOpen: (n: number) => `${n} open`,
    complete: "complete",
    footerNote: "Saves all sections as a draft. Submit the whole survey at the top with “Submit survey”.",
    saveDraft: "Save",
    submitSurvey: "Submit survey",
    savedNotice: (n: string) => `${n} answers saved (draft).`,
    submittedNotice: (n: string) => `Survey submitted — ${n} answers are now with your investors for review.`,
    missingNotice: (n: string) => `${n} required questions have no answer. The first one is marked below — answer it or choose “Not available”.`,
    missingRow: "Answer missing",
    statusSubmitted: "Submitted",
    statusInProgress: "In progress",
    changedAfterSubmit: (n: number) => `${n} answers changed after submission — please submit again.`,
    naLabel: "Not available / not applicable",
    naShort: "N/A",
    naReason: "Why is this not available? (required)",
    statusSaved: "saved",
    confirmTitle: "All questions are answered — submit now?",
    confirmBody: "Once submitted, your investors review your answers. You can still correct answers afterwards — every correction goes back to them for review.",
    confirmYes: "Yes, submit survey",
    confirmNo: "Cancel",
    missingList: (n: number) => `Show open questions (${n})`,
    autosaveIdle: "Changes are saved automatically",
    autosaveDirty: "Unsaved changes …",
    autosaveSaving: "Saving …",
    autosaveSaved: (t: string) => `Saved automatically at ${t}`,
    autosaveFailed: (m: string) => `Not saved: ${m}`,
    leaveWarning: "You have unsaved changes.",
    notSubmittedTitle: "Not submitted yet",
    notDoneTitle: "Not marked as done yet",
    answeredBy: (name: string | null, at: string) => (name ? `Answered by ${name} · ${at}` : `Answered · ${at}`),
    calculatedAt: (at: string) => `Calculated · ${at}`,
    assignedTo: (who: string) => `Assigned to ${who}`,
    allFunds: "all funds",
    only: (names: string) => `only ${names}`,
    notApplicableBadge: "n/a",
    notApplicable: (code: string) => `Not applicable because ${code} was answered with No.`,
    notApplicableYes: (code: string) => `Not applicable because ${code} was answered with Yes.`,
    notApplicableZero: (code: string) => `Not applicable because ${code} is 0.`,
    notApplicableChoice: (code: string) => `Not applicable based on your answer to ${code}.`,
    pendingReview: "pending review",
    review: "Review",
    reviewReturned: "Returned — action needed",
    reviewReturnedHint: "Correct the answer or explain it in the comment, then resubmit. Your investors review the new version.",
    reviewNoReturned: "Nothing returned",
    reviewNoReturnedBody: "When an investor returns an answer, it shows up here as an open point.",
    resubmit: "Resubmit corrections",
    resubmittedNotice: (n: string) => `${n} ${n === "1" ? "correction" : "corrections"} resubmitted — your investors will review ${n === "1" ? "it" : "them"} again.`,
    reviewWaiting: "Waiting for review",
    reviewApproved: "Approved",
    correctedTo: (v: string) => `corrected to ${v}`,
    reviewNothing: "No answers",
    reviewAllInvestors: "All investors",
    reviewPending: "pending",
    reviewChanged: "changed after submission",
    reviewNotSubmitted: "Nothing submitted yet — reviews start after “Submit survey”.",
    noAnswer: "— no answer —",
    noneOfThese: "None of these",
    noteFor: (label: string) => `Comment on ${label} (optional)`,
    yes: "Yes",
    no: "No",
    carry: (s: string) => `Previous year: ${s} — pre-filled. Please check, don't just wave it through.`,
    previous: (s: string) => `Previous year: ${s}`,
    helpToggle: "How to answer",
    helpCalc: "How it's calculated",
    noteRequired: "Please explain (required)",
    currencyUnset: "(currency as per 0.1.12)",
    paiGroup: "SFDR – Principal Adverse Impacts",
    calculated: "calculated",
    calcMissing: (where: CalcWhere) =>
      `calculated from the answers ${where === "above and below" ? "above and below" : where}`,
    calcPartial: "so far – {filled} of {total} answers",
    calcExcludes: "excl. {codes} (not available / not applicable)",
    calcNotAvailable: "n/a – none of the parts available",
    copyMissing: (code: string) => `taken from ${code}`,
    copyFrom: (code: string) => `from ${code}`,
    linkedFrom: (code: string) => `from ${code} ↑`,
    linkedEmpty: "not answered above yet",
    linkedBadge: "linked",
    sumCheck: {
      "sector-energy": "Sector energy consumption adds up to {sum} kWh – more than the total energy consumption in 2.4.1 ({total} kWh).",
      "sector-revenue": "Sector revenues add up to {sum} – more than the annual gross revenue in 0.1.9 ({total}).",
      "nonrenewable-sources": "The breakdown by source adds up to {sum} kWh – more than the non-renewable energy consumption in PAI 5.2 ({total} kWh).",
      "board-under-represented": "Board members from under-represented groups ({sum}) – more than the total number of board members ({total}).",
      "board-independent": "Independent board members ({sum}) – more than the total number of board members ({total}).",
    },
    calcNegative: "the parts add up to more than the total",
    helpDefinition: "Definition",
    helpLinks: "More information",
  },
} as const;

type Text = (typeof TEXT)[Locale];

export type PortalSearchParams = { as?: string; fund?: string; imported?: string; p?: string; f?: string; error?: string; saved?: string; mode?: string; submitted?: string; missing?: string; first?: string; confirm?: string; done?: string; resubmitted?: string; vc?: string };
type SP = PortalSearchParams;

/**
 * KPI-Eingabe aus Sicht des Portfoliounternehmens.
 *
 * Eigener Kopf mit Firma und
 * Periode, Fortschritt, Felder nach Typ, schreibgeschützt sobald freigegeben.
 * Zugeschnitten auf ESG heißt: gruppiert nach der Gliederung des Rahmenwerks
 * statt nach einer festen Feldliste, mit Referenz und Erhebungshinweis an
 * jeder Frage — bei 187 Invest-Europe-Fragen ist die Frage ohne ihren Kontext
 * nicht beantwortbar.
 *
 * Interne Rollen können über „Ansicht als" auf jede sichtbare Einheit
 * umschalten. Das ist bewußt keine Identitätsübernahme: gespeichert wird unter
 * dem eigenen Konto, und die Kopfzeile sagt das auch.
 */
export async function PortalView({
  searchParams,
  view = "survey",
}: {
  searchParams: Promise<SP>;
  /**
   * „survey": ganzer Fragebogen (ESG survey); „tasks": nur Zugewiesenes (My tasks);
   * „vc": „Fund & GP survey" — das VC-Team beantwortet Fondsebene und GP-Ebene selbst
   * (englisch, ohne Vorschau-Hinweis, Umschalter nur über Fonds/Manager mit Kampagne).
   * „review": Firmen-Admins — Zurückgewiesenes zum Korrigieren, Wartendes und Freigegebenes gesammelt.
   */
  view?: "survey" | "tasks" | "vc" | "review";
}) {
  const sp = await searchParams;
  const { session } = await getSession();
  // Betreiber hat keine Firmen – zurück zu Investors (Audit 2026-10-09).
  if (session && isOperator(session)) redirect("/investors");
  if (!session) return null;
  const isInternal = isTeamRole(session.role);
  // Nur lesen (Rollen 2026-10-09): Fund & GP survey beantworten Admins und Editoren,
  // die Firmenvorschau bearbeiten nur Admins; Auditoren sehen überall nur.
  // Company preview ist für alle nur Vorschau (2026-10-09): eine Firmenantwort gilt für alle Investoren —
  // korrigiert wird in der Review queue („correct“), nur für den eigenen Mandanten.
  const readOnly = isInternal && (view !== "vc" || !hasMinRole(session.role, "contributor"));
  const canSubmit = !readOnly && (await canSubmitSurvey(session));
  // Firmen-Editoren arbeiten nur in „My tasks".
  if ((view === "survey" || view === "review") && session.role === "external_contributor" && !canSubmit) redirect("/tasks");
  const membership = view === "tasks" ? await companyMembership(session.userId) : null;

  // VC-Seite englisch (TODO 42) — auch die Company preview, Firmen sehen den Fragebogen englisch.
  const locale = view === "vc" || isInternal ? "en" : localeFor(session.role);
  const L = TEXT[locale];

  const [units, own] = await Promise.all([
    view === "vc" ? listOwnSurveyUnits() : listPortalUnits(),
    findOwnOrgUnit(session.userId),
  ]);
  if (units.error) {
    return (
      <>
        <PageHeader spec="2.2" title={L.title} />
        <div className="px-6 py-6"><DbErrorNotice error={units.error} /></div>
      </>
    );
  }

  // „KPI-Eingabe" intern = Vorschau, wie eine Portfoliofirma den Fragebogen sieht —
  // Fonds und Manager beantworten ihre Ebenen unter „Fund & GP survey".
  const listed =
    view === "survey" && isInternal ? units.data.filter((u) => u.kind !== "fund" && u.kind !== "manager") : units.data;

  // Company preview: Fondsfilter (nur eigene Fonds) — Firmenauswahl und Fragen auf
  // die Portfoliofirmen bzw. Fragen dieses Fonds beschränkt.
  const preview = view === "survey" && isInternal;
  const house = preview ? houseManagerIds(session.tenantId, await listHouseParents()) : [];
  const ownFunds = preview ? ((await listFunds()).data ?? []).filter((f) => house.includes(f.manager_id ?? "")) : [];
  const fund = ownFunds.find((f) => f.id === sp.fund) ?? null;
  const fundCompanies = fund ? new Set(((await listHoldings(fund.id)).data ?? []).map((h) => h.company_id)) : null;
  const shown = fundCompanies ? listed.filter((u) => fundCompanies.has(u.id)) : listed;

  // Externe sehen genau ihre Einheit; intern entscheidet der ?as=-Parameter.
  const selectedId =
    view === "vc"
      ? (sp.as && units.data.some((u) => u.id === sp.as) ? sp.as : units.data[0]?.id)
      : isInternal
        ? (sp.as && shown.some((u) => u.id === sp.as) ? sp.as : shown[0]?.id)
        : (own.data ?? undefined);
  const unit = shown.find((u) => u.id === selectedId) ?? null;

  if (!unit) {
    return (
      <>
        <PageHeader spec="2.2" title={view === "vc" ? L.vcTitle : L.title} />
        <div className="px-6 py-6">
          <Notice tone="info" title={view === "vc" ? L.vcNoUnitTitle : L.noUnitTitle}>
            {view === "vc" ? L.vcNoUnitBody : L.noUnitBody}
          </Notice>
        </div>
      </>
    );
  }

  const portal = await loadPortal(
    unit.id,
    view === "tasks" ? { assignedTo: { userId: session.userId, department: membership?.department ?? null } } : undefined,
  );
  const active =
    portal.data?.find((pp) => pp.periodId === sp.p) ?? portal.data?.[0] ?? null;
  // Alles, was nur von der Periode abhängt, gleichzeitig (Performance, 2026-10-09).
  const [doneAt, calc, reviewsRes, people] = await Promise.all([
    view === "tasks" && active ? taskDoneAt(unit.id, active.periodId, session.userId) : Promise.resolve(null),
    view === "vc" && active ? surveyCalc(unit.id, active.periodId) : Promise.resolve(null),
    active ? listReviewsForUnit(unit.id, active.periodId) : Promise.resolve(null),
    // „ESG survey" für Admins/VC: unter jeder Antwort, wer sie zuletzt gespeichert hat (bzw. wem sie zugewiesen ist).
    view !== "tasks" && canSubmit && active
      ? userNames(active.sections.flatMap((s) => s.questions).flatMap((q) => [q.value?.updated_by ?? "", q.item.assignee_id ?? ""]))
      : Promise.resolve(null),
  ]);
  // Fund & GP survey: Fragen aus der Fondsrechnung (TODO 36) — Rechenwert als Standard, Eingabe überschreibt.
  if (calc && active) {
    for (const q of active.sections.flatMap((s) => s.questions)) {
      const c = calc.get(q.metric.key);
      if (!c) continue;
      const stored = q.value && q.value.value_number !== null ? Math.round(Number(q.value.value_number) * 100) / 100 : null;
      q.fundCalc = { ...c, overridden: Boolean(q.value && q.value.source !== "calculated" && c.value !== null && stored !== c.value) };
    }
  }
  // Belege je Antwort (SPEC §2.17) — direkt an die Fragen gehängt.
  if (active) {
    const qs = active.sections.flatMap((s) => s.questions);
    const ev = await listEvidence(qs.map((q) => q.value?.id).filter((x): x is string => Boolean(x)));
    for (const q of qs) if (q.value) q.evidence = ev.get(q.value.id) ?? [];
  }
  // Schritt 2: Prüfungen je VC — die Firma sieht alle Investoren, der VC nur sich.
  const reviews: ValueReviewRow[] = reviewsRes?.data ?? [];

  // Company preview: nur die Fragen des gewählten Fonds, Stand je Antwort für den eigenen Mandanten.
  let previewStats: { total: number; received: number; approved: number; returned: number } | null = null;
  if (preview && active) {
    if (fund) {
      for (const s of active.sections) s.questions = s.questions.filter((q) => q.askedBy.some((f) => f.id === fund.id));
      active.sections = active.sections.filter((s) => s.questions.length > 0);
      const pf = active.progressByFund.find((x) => x.fund.id === fund.id);
      if (pf) active.progress = pf;
    }
    const drafts = await draftMetricIds(unit.id, active.periodId);
    const reviewBase = `/tasks/${unit.id}?period=${active.periodId}`;
    const st = { total: 0, received: 0, approved: 0, returned: 0 };
    for (const q of active.sections.flatMap((s) => s.questions)) {
      if (q.notApplicable) continue;
      st.total++;
      const v = q.value && q.value.status !== "draft" ? q.value : null;
      let state: PreviewState;
      if (!v) state = drafts.has(q.metric.id) ? "progress" : "open";
      else {
        const mine = reviews.filter((r) => r.value_id === v.id);
        const cur = mine.find((r) => r.current_version_no !== null && r.version_no === r.current_version_no);
        state = cur ? (cur.decision === "rejected" ? "returned" : cur.corrected ? "corrected" : "approved") : mine.length > 0 ? "again" : "received";
      }
      if (v) st.received++;
      if (state === "approved" || state === "corrected") st.approved++;
      if (state === "returned") st.returned++;
      q.preview = { state, reviewHref: v && (state === "received" || state === "again") ? `${reviewBase}#a-${v.id}` : null };
    }
    previewStats = st;
  }
  // Schritt 3: 0.1.1–0.1.3 aus den Stammdaten vorbelegt (ein Objekt für alle VCs).
  const prefill = masterPrefill(unit);

  return (
    <>
      <PageHeader
        spec="2.2"
        title={unit.name}
        subtitle={[
          view === "tasks" ? L.myTasks : view === "review" ? L.review : view === "vc" ? (unit.kind === "manager" ? L.gpSurvey : L.fundSurvey) : L.survey,
          unit.pc_tier ? PC_TIER_LABELS[unit.pc_tier] : null,
          active && view !== "vc" ? L.requestedBy(active.funds.map((x) => x.name)) : null,
          active?.dueOn ? L.due(active.dueOn) : null,
        ]
          .filter(Boolean)
          .join(" · ")}
        action={
          view === "vc" ? (
            // Eigene Erhebung: nur GP und Fonds mit Kampagne (GET, kein Server-Action nötig).
            <form action="/survey" className="flex items-end gap-2">
              <div>
                <label htmlFor="as" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                  {L.vcSwitch}
                </label>
                <AutoSubmitSelect id="as" name="as" compact defaultValue={unit.id} className="w-64">
                  {units.data.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.kind === "manager" ? L.gpPrefix : L.fundPrefix}
                      {u.name}
                    </option>
                  ))}
                </AutoSubmitSelect>
              </div>
            </form>
          ) : isInternal ? (
            // Fonds und Firma (GET): ein Fonds grenzt die Firmen auf seine Portfoliofirmen ein.
            <form action="/portal" className="flex items-end gap-2">
              <div>
                <label htmlFor="fund" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                  Fund
                </label>
                <AutoSubmitSelect id="fund" name="fund" compact defaultValue={fund?.id ?? ""} className="w-48">
                  <option value="">All my funds</option>
                  {ownFunds.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </AutoSubmitSelect>
              </div>
              <div>
                <label htmlFor="as" className="mb-1 block text-[10px] uppercase tracking-wider text-neutral-400">
                  {L.viewAs}
                </label>
                <AutoSubmitSelect id="as" name="as" compact defaultValue={unit.id} className="w-64">
                  {shown.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
                </AutoSubmitSelect>
              </div>
            </form>
          ) : undefined
        }
      />

      <div className="space-y-6 px-6 py-6">
        {isInternal && view !== "vc" && (
          <Notice tone="info" title={L.previewTitle}>
            {L.previewBody(unit.name)}
            {previewStats && (
              <span className="mt-1 block font-medium">
                {previewStats.received} of {previewStats.total} received · {previewStats.approved} approved · {previewStats.returned} returned
                {fund ? ` · questions of ${fund.name}` : ""}
              </span>
            )}
          </Notice>
        )}
        {readOnly && view === "vc" && (
          <Notice tone="info" title="Read only">
            Your role can view the Fund &amp; GP survey; admins and editors answer it.
          </Notice>
        )}

        {sp.imported && (
          <Notice tone="success" title="Imported">
            {sp.imported} answers imported as drafts — check them below and submit the survey as usual.
          </Notice>
        )}
        {sp.error && (
          <Notice tone="error" title={L.notSaved}>
            {sp.error}
          </Notice>
        )}
        {sp.saved && <Notice tone="success">{L.savedNotice(sp.saved)}</Notice>}
        {sp.submitted && <Notice tone="success">{L.submittedNotice(sp.submitted)}</Notice>}
        {sp.done && <Notice tone="success">{L.doneNotice}</Notice>}
        {sp.resubmitted && <Notice tone="success">{L.resubmittedNotice(sp.resubmitted)}</Notice>}
        {sp.missing && <Notice tone="error" title={view === "tasks" ? L.notDoneTitle : L.notSubmittedTitle}>{L.missingNotice(sp.missing)}</Notice>}

        {portal.error ? (
          <DbErrorNotice error={portal.error} />
        ) : portal.data.length === 0 ? (
          <Card>
            <CardHeader title={view === "tasks" ? L.myTasks : L.noSurveyTitle} />
            <EmptyState title={view === "tasks" ? L.nothingAssignedTitle : L.noSurveyEmpty}>
              {view === "tasks"
                ? canSubmit
                  ? L.nothingAssignedAdminBody
                  : L.nothingAssignedBody
                : L.noSurveyBody(unit.name)}
            </EmptyState>
          </Card>
        ) : (
          <>
            {/* Immer nur eine Periode zeigen: ein vollständiger
                Invest-Europe-Fragebogen ist gut ein Megabyte HTML. Innerhalb
                der Periode steht jede Frage genau einmal, egal wie viele
                Fonds sie stellen. */}
            {portal.data.length > 1 && (
              <PeriodTabs periods={portal.data} activeId={active?.periodId} as={sp.as} base={view === "review" ? "/review" : view === "tasks" ? "/tasks" : "/portal"} L={L} />
            )}
            {active && view === "review" && (
              <ReviewBlock period={active} as={sp.as} vc={sp.vc} reviews={reviews} unitName={unit.name} prefill={prefill} locale={locale} L={L} />
            )}
            {active && view !== "review" && (
              <PeriodBlock
                period={active}
                as={sp.as}
                filter={sp.f}
                firstMissing={sp.first}
                showMissing={Boolean(sp.missing)}
                confirm={sp.confirm === "1"}
                canSubmit={canSubmit}
                readOnly={readOnly}
                view={view}
                doneAt={doneAt}
                people={people}
                reviews={reviews}
                unitName={unit.name}
                prefill={prefill}
                locale={locale}
                L={L}
              />
            )}
          </>
        )}
      </div>
    </>
  );
}

/** Umschalter, wenn für eine Einheit mehrere Perioden offen sind. */
function PeriodTabs({
  periods, activeId, as, base = "/portal", L,
}: { periods: PortalPeriod[]; activeId?: string; as?: string; base?: string; L: Text }) {
  return (
    <nav aria-label={L.openPeriods} className="flex flex-wrap gap-2">
      {periods.map((pp) => {
        const params = new URLSearchParams({ p: pp.periodId });
        if (as) params.set("as", as);
        const isActive = pp.periodId === activeId;
        return (
          <Link
            key={pp.periodId}
            href={`${base}?${params.toString()}`}
            className={`rounded-lg border px-3 py-1.5 text-xs ${
              isActive
                ? "border-neutral-900 bg-neutral-900 text-white"
                : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
            }`}
          >
            {pp.periodLabel}
            <span className={isActive ? "ml-2 text-white/60" : "ml-2 text-neutral-400"}>
              {pp.progress.answered}/{pp.progress.total}
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

/** „m (currency)" → „m EUR", solange keine Währung gewählt ist → Hinweis auf 0.1.12. */
function unitLabel(unit: string | null, currency: string | null, L: Text): string | null {
  return unit ? unit.replace(CURRENCY_TOKEN, currency ?? L.currencyUnset) : null;
}

type QuestionRef = { code: string | null; name: string; position: number; itemId: string; choice: string | null };
type CalcWhere = "above" | "below" | "above and below";

/** Wo stehen die Eingänge einer Rechnung relativ zur berechneten Frage? (für „calculated from the answers …") */
function calcWhere(f: Formula, position: number, byKey: Map<string, QuestionRef>): CalcWhere {
  const pos = f.of.map((k) => byKey.get(k)?.position ?? -1);
  const above = pos.some((p) => p < position);
  const below = pos.some((p) => p > position);
  return above && below ? "above and below" : below ? "below" : "above";
}

/** Rechenweg einer berechneten Frage, eine Zeile je Eingang: „  0.1.7 FTE …", „− 3.1.1 Female FTE …". */
function calculationLines(f: Formula, byKey: Map<string, QuestionRef>): string[] {
  const signs = formulaSigns(f);
  return f.of.map((key, i) => {
    const q = byKey.get(key);
    const label = q ? `${q.code ?? ""} ${q.name}`.trim() : key;
    const op = i === 0 ? (signs[0] < 0 ? "−" : " ") : signs[i] < 0 ? "−" : "+";
    return `${op} ${label}`;
  });
}

/** Stellen alle anfragenden Fonds diese Frage? */
function isShared(q: PortalQuestion, funds: PortalFund[]): boolean {
  return funds.length > 0 && funds.every((f) => q.askedBy.some((a) => a.id === f.id));
}

function applyFilter(questions: PortalQuestion[], funds: PortalFund[], filter: string): PortalQuestion[] {
  if (filter === "shared") return questions.filter((q) => isShared(q, funds));
  if (filter === "extra") return questions.filter((q) => !isShared(q, funds));
  if (filter.startsWith("fund:")) {
    const id = filter.slice(5);
    return questions.filter((q) => q.askedBy.some((f) => f.id === id));
  }
  return questions;
}

type InvestorState = {
  id: string; name: string; decision: "approved" | "rejected" | null; comment: string | null; versionNo: number | null;
  /** Freigeben mit Korrektur: der Wert, den dieser Investor statt der Antwort verwendet. */
  correction: TypedValue | null;
};
type ReviewState = "returned" | "waiting" | "approved" | "none";

/**
 * Stand einer Antwort je Investor (Mandant): Entscheidung an der aktuellen
 * Version; ältere Entscheidungen zählen nicht. Mit vc nur dieser Investor.
 */
function reviewState(q: PortalQuestion, reviews: ValueReviewRow[], vc?: string): { state: ReviewState; investors: InvestorState[] } {
  const asking = new Map<string, string>();
  for (const f of q.askedBy) if (f.managerId && (!vc || f.managerId === vc)) asking.set(f.managerId, f.managerName ?? "—");
  const v = q.value;
  if (!v || !v.current_version_id || asking.size === 0) return { state: "none", investors: [] };
  const mine = reviews.filter((r) => r.value_id === v.id);
  const investors: InvestorState[] = [...asking].map(([id, name]) => {
    const r = mine.find((x) => x.tenant_id === id && x.current_version_no !== null && x.version_no === x.current_version_no);
    return { id, name, decision: r?.decision ?? null, comment: r?.comment ?? null, versionNo: r?.version_no ?? null, correction: r ? correctedValue(r) : null };
  });
  const state: ReviewState = investors.some((i) => i.decision === "rejected")
    ? "returned"
    : investors.every((i) => i.decision === "approved")
      ? "approved"
      : "waiting";
  return { state, investors };
}

/** Reiter „Review": Zurückgewiesenes als offene Punkte (editierbar), Wartendes und Freigegebenes gesammelt. */
function ReviewBlock({
  period: pp, as, vc, reviews, unitName, prefill, locale, L,
}: {
  period: PortalPeriod; as?: string; vc?: string; reviews: ValueReviewRow[]; unitName: string; prefill: Record<string, string>; locale: Locale; L: Text;
}) {
  const all = pp.sections.flatMap((s) => s.questions);
  const currencyValue = all.find((q) => q.metric.key === CURRENCY_METRIC)?.value?.value_json;
  const currency = typeof currencyValue === "string" ? currencyValue : null;
  const questionByKey = new Map<string, QuestionRef>(all.map((q, i) => [
    q.metric.key,
    { code: q.code, name: q.metric.name, position: i, itemId: q.item.id, choice: typeof q.value?.value_json === "string" ? q.value.value_json : null },
  ]));
  const investors = [...new Map(pp.funds.filter((f) => f.managerId).map((f) => [f.managerId!, f.managerName ?? "—"]))];
  const filter = vc && investors.some(([id]) => id === vc) ? vc : undefined;
  const rows = all.map((q) => ({ q, ...reviewState(q, reviews, filter) }));
  const returned = rows.filter((r) => r.state === "returned");
  const waiting = rows.filter((r) => r.state === "waiting");
  const approved = rows.filter((r) => r.state === "approved");
  const sectionOf = (q: PortalQuestion) => pp.sections.find((s) => s.questions.includes(q))!;
  const href = (id?: string) => {
    const params = new URLSearchParams({ p: pp.periodId });
    if (as) params.set("as", as);
    if (id) params.set("vc", id);
    return `/review?${params.toString()}`;
  };

  const investorChips = (list: InvestorState[]) =>
    list.map((i) => (
      <Badge key={i.id} tone={i.correction ? "amber" : i.decision === "approved" ? "green" : i.decision === "rejected" ? "red" : "muted"}>
        {i.name}: {i.correction ? `${L.correctedTo(formatValue(i.correction, undefined, locale))}${i.comment ? ` – ${i.comment}` : ""}` : i.decision ? L.status[i.decision] : L.reviewPending}
      </Badge>
    ));

  // Gesammelte Liste (nur Ansicht), nach Oberabschnitt gruppiert.
  const list = (items: typeof rows) => {
    let lastGroup: string | null = null;
    return (
      <ul className="divide-y divide-neutral-100">
        {items.map(({ q, investors: inv }) => {
          const { group, title } = sectionHeading(sectionOf(q), L);
          const head = group ?? title;
          const showHead = head !== lastGroup;
          lastGroup = head;
          return (
            <li key={q.item.id} className="px-5 py-2.5">
              {showHead && <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">{head}</p>}
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                {q.code && <code className="shrink-0 font-mono text-[11px] text-neutral-400">{q.code}</code>}
                <span className="min-w-0 flex-1 text-sm text-neutral-700">{q.metric.name}</span>
                <span className="text-sm font-medium text-neutral-900">
                  {q.value ? (isNotAvailable(q.value) ? L.naShort : formatValue(q.value, { unit: unitLabel(q.metric.unit, currency, L) }, locale)) : "—"}
                </span>
                {q.value?.status === "draft" && <Badge tone="amber">{L.reviewChanged}</Badge>}
                <span className="flex flex-wrap gap-1">{investorChips(inv)}</span>
              </div>
            </li>
          );
        })}
      </ul>
    );
  };

  return (
    <div className="space-y-4">
      {investors.length > 1 && (
        <nav aria-label={L.filterLabel} className="flex flex-wrap gap-2">
          {[[undefined, L.reviewAllInvestors] as const, ...investors.map(([id, name]) => [id, name] as const)].map(([id, label]) => {
            const isActive = id === filter;
            return (
              <Link
                key={id ?? "all"}
                href={href(id)}
                className={`rounded-full border px-3 py-1 text-xs ${
                  isActive ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
                }`}
              >
                {label}
              </Link>
            );
          })}
        </nav>
      )}

      {/* 1) Zurückgewiesen: dieselben Fragezeilen wie im Fragebogen, nur diese werden erneut eingereicht. */}
      <form action={savePortalAction} id="portal-form" className="space-y-4">
        <input type="hidden" name="period_id" value={pp.periodId} />
        <input type="hidden" name="view" value="review" />
        {as && <input type="hidden" name="as" value={as} />}
        <CurrencyUnitSync unsetLabel={L.currencyUnset} />
        <NumberNormalizer />
        <RequiredNotes requiredLabel={L.noteRequired} />
        <div className={`overflow-hidden rounded-xl border bg-white ${returned.length > 0 ? "border-red-200" : "border-neutral-200"}`}>
          <div className={`flex flex-wrap items-center gap-3 border-b px-5 py-3 ${returned.length > 0 ? "border-red-100 bg-red-50/60" : "border-neutral-200"}`}>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-neutral-900">
                {L.reviewReturned} <span className={`ml-1 ${returned.length > 0 ? "text-red-700" : "text-neutral-400"}`}>{returned.length}</span>
              </p>
              {returned.length > 0 && <p className="mt-0.5 text-xs text-neutral-600">{L.reviewReturnedHint}</p>}
            </div>
            {returned.length > 0 && (
              <>
                <AutoSave
                  formId="portal-form"
                  answeredLabel={L.answered(0, 0).replace(/\d+/g, "{n}")}
                  labels={{
                    idle: L.autosaveIdle,
                    dirty: L.autosaveDirty,
                    saving: L.autosaveSaving,
                    saved: L.autosaveSaved("{t}"),
                    failed: L.autosaveFailed("{m}"),
                    leave: L.leaveWarning,
                  }}
                />
                <Button type="submit" name="mode" value="resubmit">
                  {L.resubmit}
                </Button>
              </>
            )}
          </div>
          {returned.length === 0 ? (
            <EmptyState title={L.reviewNoReturned}>
              {rows.some((r) => r.state !== "none") ? L.reviewNoReturnedBody : L.reviewNotSubmitted}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-neutral-100">
              {returned.map(({ q }) => (
                <QuestionRow
                  key={q.item.id}
                  question={q}
                  funds={pp.funds}
                  locale={locale}
                  currency={currency}
                  questionByKey={questionByKey}
                  people={null}
                  reviews={reviews}
                  unitName={unitName}
                  prefill={prefill}
                  L={L}
                />
              ))}
            </ul>
          )}
        </div>
      </form>

      {/* 2) Wartet auf Prüfung, 3) Freigegeben — gesammelt, zugeklappt. */}
      {[
        { title: L.reviewWaiting, items: waiting, tone: "blue" as const },
        { title: L.reviewApproved, items: approved, tone: "green" as const },
      ].map(({ title, items, tone }) => (
        <details key={title} className="group overflow-hidden rounded-xl border border-neutral-200 bg-white">
          <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 hover:bg-neutral-50">
            <span aria-hidden className="shrink-0 text-neutral-400 transition-transform group-open:rotate-90">▸</span>
            <span className="flex-1 text-sm font-semibold text-neutral-900">{title}</span>
            <Badge tone={items.length > 0 ? tone : "muted"}>{items.length}</Badge>
          </summary>
          <div className="border-t border-neutral-200">
            {items.length === 0 ? <EmptyState title={L.reviewNothing} /> : list(items)}
          </div>
        </details>
      ))}
    </div>
  );
}

function PeriodBlock({
  period: pp, as, filter, firstMissing, showMissing, confirm, canSubmit, readOnly, view, doneAt, people, reviews, unitName, prefill, locale, L,
}: {
  /** Nur ansehen (Auditor; Firmenvorschau für Nicht-Admins) — alle Felder gesperrt. */
  readOnly: boolean;
  /** Vorbelegung aus den Stammdaten (metrics.key → Rohwert), lib/company-id.ts. */
  prefill: Record<string, string>;
  reviews: ValueReviewRow[];
  /** Name der Einheit — Vorbelegung z. B. für „GP name" (PREFILL_UNIT_NAME). */
  unitName: string;
  /** Namen für „Answered by …" (nur ESG survey für Admins/VC), sonst null. */
  people: Map<string, string> | null;
  view: "survey" | "tasks" | "vc" | "review";
  /** „My tasks": wann der eigene Teil als erledigt gemeldet wurde (null = offen). */
  doneAt: string | null;
  period: PortalPeriod; as?: string; filter?: string; firstMissing?: string; showMissing: boolean; confirm: boolean;
  /** Firmen-Editoren reichen nicht ein — der Admin reicht gesammelt ein. */
  canSubmit: boolean;
  locale: Locale; L: Text;
}) {
  const f = filter ?? "all";
  const all = pp.sections.flatMap((s) => s.questions);
  const currencyValue = all.find((q) => q.metric.key === CURRENCY_METRIC)?.value?.value_json;
  const currency = typeof currencyValue === "string" ? currencyValue : null;
  const sharedCount = all.filter((q) => isShared(q, pp.funds)).length;
  const extraCount = all.length - sharedCount;
  const pct = pp.progress.total === 0 ? 0 : Math.round((pp.progress.answered / pp.progress.total) * 100);
  const required = all.filter((q) => !q.notApplicable);
  const questionByKey = new Map<string, QuestionRef>(all.map((q, i) => [
      q.metric.key,
      {
        code: q.code,
        name: q.metric.name,
        position: i,
        itemId: q.item.id,
        choice: typeof q.value?.value_json === "string" ? q.value.value_json : null,
      },
    ]));
  // Nach „Submit survey" mit Lücken: alle offenen Pflichtfragen markieren und auflisten.
  const missingQs = showMissing ? required.filter((q) => !q.value && q.item.status !== "approved") : [];
  const missingIds = new Set(missingQs.map((q) => q.item.id));
  const allSubmitted =
    required.length > 0 && required.every((q) => ["submitted", "in_review", "approved"].includes(q.item.status));
  // Nach dem Einreichen geändert = es gibt eine eingereichte Version, der Wert steht aber wieder auf Entwurf.
  const changedAfterSubmit = required.filter((q) => q.value?.status === "draft" && q.value.current_version_id).length;

  const href = (value: string) => {
    const params = new URLSearchParams({ p: pp.periodId });
    if (as) params.set("as", as);
    if (value !== "all") params.set("f", value);
    return `/portal?${params.toString()}`;
  };

  const chips: { value: string; label: string; count: number }[] = [
    { value: "all", label: L.allQuestions, count: all.length },
  ];
  if (pp.funds.length > 1) {
    chips.push({ value: "shared", label: L.byAllFunds, count: sharedCount });
    chips.push({ value: "extra", label: L.singleFunds, count: extraCount });
  }
  if (pp.funds.length > 1) {
    for (const fund of pp.funds) {
      chips.push({
        value: `fund:${fund.id}`,
        label: fund.name,
        count: all.filter((q) => q.askedBy.some((a) => a.id === fund.id)).length,
      });
    }
  }

  const sections = pp.sections
    .map((s) => ({ ...s, questions: applyFilter(s.questions, pp.funds, f), mirrors: f === "all" ? s.mirrors : [] }))
    .filter((s) => s.questions.length > 0 || s.mirrors.length > 0);

  return (
    <div className="space-y-4">
      <CurrencyUnitSync unsetLabel={L.currencyUnset} />
      <NumberNormalizer />
      <ConditionalQuestions />
      <LinkSwitches />
      <RequiredNotes requiredLabel={L.noteRequired} />
      {/* Je Einheit und Periode: auf-/zugeklappte Abschnitte und Scrollposition. */}
      <SectionMemory storageKey={`${pp.periodId}:${pp.sections[0]?.questions[0]?.item.org_unit_id ?? ""}`} />
      {/* Ein Formular für den ganzen Fragebogen: „Save" speichert alles als
          Entwurf, „Submit survey" prüft auf Vollständigkeit und reicht ein. */}
      <form action={savePortalAction} id="portal-form" className="space-y-4">
      {/* Gesperrt für Nur-Lesen: ein fieldset sperrt alle Felder und Knöpfe darin. */}
      <fieldset disabled={readOnly} className="min-w-0 space-y-4">
      <input type="hidden" name="period_id" value={pp.periodId} />
      <input type="hidden" name="view" value={view} />
      {as && <input type="hidden" name="as" value={as} />}

      {/* Fortschritt bleibt beim Scrollen oben stehen. */}
      <div className="sticky top-0 z-20 -mx-6 border-b border-neutral-200 bg-white/95 px-6 py-3 backdrop-blur">
        <div className="grid grid-cols-1 items-center gap-3 md:grid-cols-[1fr_auto_1fr]">
          <div className="flex min-w-0 items-center gap-2 text-sm font-semibold text-neutral-900">
            {view === "tasks" ? L.myTasks : L.survey} {pp.periodLabel}
            {allSubmitted && <Badge tone="green">{L.statusSubmitted}</Badge>}
            {view === "tasks" && doneAt && <Badge tone="green">{L.doneBadge}</Badge>}
          </div>
          <div className="flex items-center gap-3">
            <div className="h-2 w-56 overflow-hidden rounded-full bg-neutral-100 lg:w-72">
              <div data-progress-bar className="h-full rounded-full bg-brand transition-all" style={{ width: `${pct}%` }} />
            </div>
            <span data-progress-text className="w-36 shrink-0 text-sm text-neutral-700">
              {L.answered(pp.progress.answered, pp.progress.total)}
            </span>
          </div>
          <div className="flex items-center justify-end gap-3">
            <AutoSave
              formId="portal-form"
              answeredLabel={L.answered(0, 0).replace(/\d+/g, "{n}")}
              labels={{
                idle: L.autosaveIdle,
                dirty: L.autosaveDirty,
                saving: L.autosaveSaving,
                saved: L.autosaveSaved("{t}"),
                failed: L.autosaveFailed("{m}"),
                leave: L.leaveWarning,
              }}
            />
            {view === "tasks" ? (
              <Button type="submit" name="mode" value="done" variant={doneAt ? "secondary" : "primary"} title={L.markDoneHint}>
                {L.markDone}
              </Button>
            ) : canSubmit ? (
              <Button type="submit" name="mode" value="check">
                {L.submitSurvey}
              </Button>
            ) : (
              <span className="text-xs text-neutral-500">{L.adminSubmits}</span>
            )}
          </div>
        </div>
        {confirm && canSubmit && view !== "tasks" && (
          <div className="mt-3 rounded-lg border border-brand/30 bg-brand/5 px-4 py-3">
            <p className="text-sm font-semibold text-neutral-900">{L.confirmTitle}</p>
            <p className="mt-0.5 text-xs text-neutral-600">{L.confirmBody}</p>
            <div className="mt-2 flex gap-2">
              <Button type="submit" name="mode" value="final">
                {L.confirmYes}
              </Button>
              <Link
                href={`/portal${as ? `?as=${as}` : ""}`}
                className="inline-flex items-center rounded-lg border border-neutral-200 bg-white px-3 text-sm text-neutral-700 hover:bg-neutral-50"
              >
                {L.confirmNo}
              </Link>
            </div>
          </div>
        )}
        {missingQs.length > 0 && (
          <details className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs">
            <summary className="cursor-pointer font-medium text-amber-800">{L.missingList(missingQs.length)}</summary>
            <ul className="mt-2 max-h-60 space-y-0.5 overflow-y-auto">
              {missingQs.map((q) => (
                <li key={q.item.id}>
                  <a href={`#q-${q.item.id}`} className="text-amber-900 hover:underline">
                    <span className="font-mono text-[11px] text-amber-700">{q.code}</span> {q.metric.name}
                  </a>
                </li>
              ))}
            </ul>
          </details>
        )}
        {(pp.progress.rejected > 0 || changedAfterSubmit > 0) && (
          <p className="mt-2 text-xs text-red-700">
            {pp.progress.rejected > 0 && L.rejectedHint} {changedAfterSubmit > 0 && L.changedAfterSubmit(changedAfterSubmit)}
          </p>
        )}
      </div>

      {pp.funds.length > 1 && (
        <Card>
          <CardBody className="space-y-3">
            <p className="text-xs leading-relaxed text-neutral-500">
              {L.onceNote}
              {extraCount > 0 ? L.extraNote(extraCount) : L.allSame}
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {pp.progressByFund.map((pf) => (
                <div key={pf.fund.id} className="rounded-lg border border-neutral-200 px-3 py-2">
                  <div className="text-xs font-medium text-neutral-900">{pf.fund.name}</div>
                  <div className="mt-0.5 text-[11px] text-neutral-500">
                    {L.answered(pf.answered, pf.total)}
                    {pf.total - sharedCount > 0 && L.onlyThisFund(pf.total - sharedCount)}
                  </div>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      )}

      {chips.length > 1 && (
        <nav aria-label={L.filterLabel} className="flex flex-wrap gap-2">
          {chips.map((c) => {
            const isActive = c.value === f;
            return (
              <Link
                key={c.value}
                href={href(c.value)}
                className={`rounded-full border px-3 py-1 text-xs ${
                  isActive
                    ? "border-neutral-900 bg-neutral-900 text-white"
                    : "border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50"
                }`}
              >
                {c.label}
                <span className={isActive ? "ml-1.5 text-white/60" : "ml-1.5 text-neutral-400"}>{c.count}</span>
              </Link>
            );
          })}
        </nav>
      )}

      {sections.length === 0 && (
        <Card>
          <EmptyState title={L.noFilterTitle}>{L.noFilterBody}</EmptyState>
        </Card>
      )}

      {sections.map((section, i) => {
        const { group, title } = sectionHeading(section, L);
        const prevGroup = i > 0 ? sectionHeading(sections[i - 1], L).group : null;
        return (
          <div key={`${pp.periodId}-${f}-${i}`} className="space-y-4">
            {/* Oberabschnitt (GENERAL, ENVIRONMENTAL …) einmal als Trenner statt
                in jedem Kartentitel wiederholt. */}
            {group && group !== prevGroup && (
              <div className="flex items-center gap-3 pt-4">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-neutral-500">{group}</h2>
                <div className="h-px flex-1 bg-neutral-200" />
              </div>
            )}
            <SectionCard
              title={title}
              extra={Boolean(section.extraFramework)}
              questions={section.questions}
              mirrors={section.mirrors}
              funds={pp.funds}
              locale={locale}
              currency={currency}
              firstMissing={firstMissing}
              missingIds={missingIds}
              questionByKey={questionByKey}
              people={people}
              reviews={reviews}
              unitName={unitName}
              prefill={prefill}
              reportingYear={Number(pp.periodLabel.match(/\d{4}/)?.[0] ?? "") || null}
              L={L}
            />
          </div>
        );
      })}
      </fieldset>
      </form>
    </div>
  );
}

/**
 * Oberabschnitt (Trenner) und Kartentitel eines Abschnitts.
 * - Invest-Europe-Abschnitte: erstes Pfadglied ist der Oberabschnitt
 *   (GENERAL, ENVIRONMENTAL …), der Rest der Titel.
 * - SFDR-PAI-Abschnitte (Pfad mit nur einem Glied, Fragen „PAI …"): gemeinsamer
 *   Oberabschnitt „SFDR Principal Adverse Impacts".
 * - Zusatz-KPIs eines Fonds: Name des Rahmenwerks als Oberabschnitt.
 */
function sectionHeading(
  section: PortalPeriod["sections"][number],
  L: Text,
): { group: string | null; title: string } {
  const path = section.path;
  if (section.extraFramework) {
    // Der Standardabschnitt „Zusatz-KPIs" wiederholt nur, was der Rahmenwerksname schon sagt.
    const rest = path.join(" › ");
    // Trenner = Manager des Fonds („Example Capital"), sonst der Rahmenwerksname.
    return {
      group: section.extraManager ?? section.extraFramework,
      title: rest && rest !== "Zusatz-KPIs" ? rest : section.extraFramework,
    };
  }
  if (path.length === 0) return { group: null, title: L.unassigned };
  if (path.length === 1 && [...section.questions, ...section.mirrors].some((q) => q.code?.startsWith("PAI"))) {
    return { group: L.paiGroup, title: path[0] };
  }
  if (path.length === 1) return { group: null, title: path[0] };
  return { group: path[0], title: path.slice(1).join(" › ") };
}

/**
 * Ein Abschnitt = ein Formular. Aufklappbar, damit ein Fragebogen mit über
 * hundert Positionen navigierbar bleibt; offen, solange darin etwas
 * unbeantwortet ist — zugeklappte Arbeit wird übersehen.
 */
function SectionCard({
  title, extra, questions, mirrors, funds, locale, currency, firstMissing, missingIds, questionByKey, people, reviews, unitName, prefill, reportingYear, L,
}: {
  prefill: Record<string, string>;
  reviews: ValueReviewRow[];
  /** Berichtsjahr aus der Periode („FY2025" → 2025) für Plausibilitätsprüfungen. */
  reportingYear: number | null;
  people: Map<string, string> | null;
  unitName: string;
  title: string; extra: boolean; questions: PortalQuestion[]; mirrors: PortalMirror[]; funds: PortalFund[]; locale: Locale;
  currency: string | null; firstMissing?: string; missingIds: Set<string>; questionByKey: Map<string, QuestionRef>; L: Text;
}) {
  // Abschnitt hängt ganz an einer Einstufung (SFDR Artikel 8/9): trifft er nicht zu,
  // ist er ausgeblendet (nicht weggelassen, damit er beim Umschalten live wieder
  // erscheinen kann) — ConditionalQuestions blendet aus/ein.
  const hideWhenOff =
    questions.length > 0 &&
    questions.every((q) => q.dependsOn) &&
    questions.some((q) => q.dependsOn && HIDE_SECTION_WHEN_OFF.has(q.dependsOn.key));
  const hiddenNow = hideWhenOff && questions.every((q) => q.notApplicable);
  // Offen = Pflichtfrage ohne gespeicherte Antwort (entfallene Folgefragen zählen nicht).
  const open = questions.filter((q) => !q.notApplicable && !q.value && q.item.status !== "approved").length;
  const hasMissing = questions.some((q) => q.item.id === firstMissing || missingIds.has(q.item.id));

  // Zusammengelegte Zeilen: „If Other - Please specify" rechts neben seiner Elternfrage,
  // Abhaklisten (CHECK_GROUPS) als Dropdown in der Zeile ihrer Oberfrage.
  const inSection = new Map(questions.map((q) => [q.metric.key, q]));
  const specifyOf = new Map<string, PortalQuestion>();
  for (const q of questions) {
    if (q.dependsOn && isOtherSpecify(q.metric.name) && inSection.has(q.dependsOn.key)) specifyOf.set(q.dependsOn.key, q);
  }
  const groupOf = new Map<string, { options: PortalQuestion[]; specify: PortalQuestion | null }>();
  for (const key of CHECK_GROUPS) {
    if (!inSection.has(key)) continue;
    const options = questions
      .filter((q) => q.dependsOn?.key === key && q.metric.value_type === "boolean")
      // „Other" ans Ende — in der Vorlage steht es mitten in der Liste (0.1.1.10 vor .11/.12).
      .sort((a, b) => isOther(a) - isOther(b) || a.sortOrder - b.sortOrder);
    if (options.length === 0) continue;
    const specify = options.map((o) => specifyOf.get(o.metric.key)).find(Boolean) ?? null;
    groupOf.set(key, { options, specify });
  }
  // Abhaklisten ohne Oberfrage: die erste Frage trägt die Zeile, die übrigen gehen darin auf.
  const listOf = new Map<string, { list: (typeof CHECK_LISTS)[number]; options: PortalQuestion[] }>();
  for (const list of CHECK_LISTS) {
    const options = questions
      .filter((q) => list.prefixes.some((p) => q.metric.key.startsWith(p)) && q.metric.value_type === "boolean")
      .sort((a, b) => isOther(a) - isOther(b) || a.sortOrder - b.sortOrder);
    if (options.length > 1) listOf.set(options[0].item.id, { list, options });
  }
  const absorbedInto = new Map<string, PortalQuestion[]>(); // Elternfrage (item.id) → mitgerenderte Fragen
  for (const [hostId, { options }] of listOf) absorbedInto.set(hostId, options.slice(1));
  for (const q of questions) {
    const group = groupOf.get(q.metric.key);
    const parts = group
      ? [...group.options, ...(group.specify ? [group.specify] : [])]
      : specifyOf.has(q.metric.key) && !questions.some((p) => groupOf.get(p.metric.key)?.options.includes(q))
        ? [specifyOf.get(q.metric.key)!]
        : [];
    if (parts.length > 0 && !listOf.has(q.item.id)) absorbedInto.set(q.item.id, parts);
  }
  const absorbed = new Set([...absorbedInto.values()].flat().map((q) => q.item.id));

  return (
    // Standard zugeklappt — der Fragebogen zeigt erst die Kategorien mit
    // „N open“. Offen nur, wo nach „Submit survey“ Antworten fehlen.
    <details
      open={hasMissing}
      data-section-key={title}
      data-hide-when-off={hideWhenOff ? "" : undefined}
      hidden={hiddenNow}
      className={`group overflow-hidden rounded-xl border bg-white ${extra ? "border-blue-200" : "border-neutral-200"}`}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 hover:bg-neutral-50">
        <span aria-hidden className="shrink-0 text-neutral-400 transition-transform group-open:rotate-90">▸</span>
        <span className="flex-1 text-sm font-semibold text-neutral-900">{title}</span>
        {questions.length === 0 ? (
          // Nur verknüpfte Zeilen (z. B. PAI 13 = Board oben): nichts zu beantworten, also weder offen noch „complete".
          <Badge tone="muted">{L.linkedBadge}</Badge>
        ) : open > 0 ? (
          <Badge tone="amber">{L.nOpen(open)}</Badge>
        ) : (
          <Badge tone="green">{L.complete}</Badge>
        )}
        {questions.length > 0 && <Badge tone="muted">{questions.length}</Badge>}
      </summary>

      <div className="border-t border-neutral-200">
        <ul className="divide-y divide-neutral-100">
          {/* Fragen und Ansichtszeilen (dieselbe Kennzahl wie weiter oben) in Vorlagen-Reihenfolge. */}
          {[...questions.filter((q) => !absorbed.has(q.item.id)).map((q) => ({ q, m: null })), ...mirrors.map((m) => ({ q: null, m }))]
            .sort((a, b) => (a.q ?? a.m!).sortOrder - (b.q ?? b.m!).sortOrder)
            .map(({ q, m }) =>
              q && listOf.has(q.item.id) ? (
                <CheckListRow
                  key={q.item.id}
                  list={listOf.get(q.item.id)!.list}
                  options={listOf.get(q.item.id)!.options}
                  locale={locale}
                  missing={
                    listOf.get(q.item.id)!.options.some((x) => x.item.id === firstMissing)
                      ? "first"
                      : listOf.get(q.item.id)!.options.some((x) => missingIds.has(x.item.id))
                        ? "other"
                        : undefined
                  }
                  L={L}
                />
              ) : q ? (
                <QuestionRow
                  key={q.item.id}
                  question={q}
                  funds={funds}
                  locale={locale}
                  currency={currency}
                  missing={
                    [q, ...(absorbedInto.get(q.item.id) ?? [])].some((x) => x.item.id === firstMissing)
                      ? "first"
                      : [q, ...(absorbedInto.get(q.item.id) ?? [])].some((x) => missingIds.has(x.item.id))
                        ? "other"
                        : undefined
                  }
                  group={groupOf.get(q.metric.key) ?? null}
                  specify={groupOf.has(q.metric.key) ? null : (specifyOf.get(q.metric.key) ?? null)}
                  absorbed={absorbedInto.get(q.item.id) ?? []}
                  questionByKey={questionByKey}
                  people={people}
                  reviews={reviews}
                  unitName={unitName}
                  prefill={prefill}
                  L={L}
                />
              ) : (
                <MirrorRow key={`m-${m!.code}`} mirror={m!} locale={locale} currency={currency} L={L} />
              ),
            )}
        </ul>
        {/* Plausibilität (nur Warnung): Teile eines Gesamtwerts in diesem Abschnitt. */}
        {(() => {
          const keys = new Set(questions.map((q) => q.metric.key));
          const rules = SUM_CHECKS.filter((r) => r.parts.some((k) => keys.has(k))).map((r) => ({ ...r, message: L.sumCheck[r.id] }));
          // Allgemein: %-Fragen 0–100, Abweichung zum Vorjahr > 50 % (Vorjahr = Vorschlag an der Frage) — TODO 10.
          const inputs = questions.filter((q) => !parseFormula(q.metric.formula));
          const prev: Record<string, number> = {};
          for (const q of inputs) {
            const s = q.item.suggested_value as { value_number?: unknown } | null;
            if (q.metric.value_type === "number" && typeof s?.value_number === "number") prev[q.metric.key] = s.value_number;
          }
          const checks = [
            ...VALUE_CHECKS.filter((c) => checkKeys(c).some((k) => keys.has(k))),
            ...percentChecks(inputs.map((q) => ({ key: q.metric.key, unit: q.metric.unit }))),
            ...(Object.keys(prev).length > 0 ? [{ kind: "deviation", prev, threshold: DEVIATION_THRESHOLD } as ValueCheck] : []),
          ];
          const codes = Object.fromEntries(questions.map((q) => [q.metric.key, q.code ?? q.metric.key]));
          return (
            <>
              {rules.length > 0 && <SumChecks rules={rules} locale={locale} />}
              {checks.length > 0 && <ValueChecks checks={checks} codes={codes} reportingYear={reportingYear} locale={locale} />}
            </>
          );
        })()}
      </div>
    </details>
  );
}

/** „Other" ans Ende einer Abhakliste — in der Vorlage steht es mitten drin (0.1.1.10 vor .11/.12). */
const isOther = (q: PortalQuestion) => Number(/^\s*other\s*$/i.test(q.metric.name));

/**
 * Abhakliste ohne Oberfrage (CHECK_LISTS, GP 0.1.3 Policies): eine Zeile mit
 * Dropdown, rechts die Kommentare der gewählten Optionen.
 */
function CheckListRow({
  list, options, locale, missing, L,
}: {
  list: { code: string; label: string };
  options: PortalQuestion[];
  locale: Locale;
  missing?: "first" | "other";
  L: Text;
}) {
  const answered = options.filter((o) => o.value).length;
  return (
    <li
      id={`q-${options[0].item.id}`}
      className={`scroll-mt-28 px-5 py-4 ${missing === "first" ? "bg-amber-50 ring-2 ring-inset ring-amber-300" : missing === "other" ? "bg-amber-50/50" : ""}`}
    >
      {options.slice(1).map((o) => (
        <span key={o.item.id} id={`q-${o.item.id}`} className="block scroll-mt-28" />
      ))}
      <div className="flex items-baseline gap-2">
        {/* Code der Fassung: Elterncode der ersten Option (2025: 0.1.3, 2026: 0.2.1). */}
        <code className="shrink-0 font-mono text-[11px] text-neutral-400">{options[0].code?.replace(/\.\d+$/, "") || list.code}</code>
        <span className="min-w-0 flex-1 text-sm font-medium text-neutral-900">{list.label}</span>
        <span className="ml-auto shrink-0 self-center">
          <Badge tone={answered === options.length ? "green" : "muted"}>
            {answered === options.length ? L.statusSaved : L.status.draft}
          </Badge>
        </span>
      </div>
      {missing && <p className="mt-1 text-xs font-medium text-amber-700">{L.missingRow}</p>}
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <CheckDropdown
          parentItemId={null}
          parentKey={null}
          initial=""
          options={options.map((o) => ({
            itemId: o.item.id,
            alsoAsked: o.alsoAsked.map((x) => x.id).join(","),
            metricKey: o.metric.key,
            label: o.metric.name,
            checked: o.value?.value_bool === true,
            answered: Boolean(o.value),
            note: o.value?.note ?? "",
          }))}
          specify={null}
          disabled={false}
          notes={{ placeholder: L.noteFor("{label}") }}
          labels={{ placeholder: L.noAnswer, none: L.noneOfThese }}
        />
      </div>
    </li>
  );
}

/** Dieselbe Kennzahl an zweiter Stelle (PAI 1.1 = 2.2.3): nur Ansicht, Klick springt zur Frage. */
function MirrorRow({ mirror: m, locale, currency, L }: { mirror: PortalMirror; locale: Locale; currency: string | null; L: Text }) {
  const unit = unitLabel(m.metric.unit, currency, L);
  const current = m.value ? formatValue(m.value, { unit: null }, locale) : null;
  const from = m.source.code ?? "";
  return (
    <li id={`m-${m.code}`} className={`px-5 py-4 ${m.notApplicable ? "opacity-50" : ""}`}>
      <div className="flex items-baseline gap-2">
        <code className="shrink-0 font-mono text-[11px] text-neutral-400">{m.code}</code>
        <span className="min-w-0 flex-1">
          <span className="text-sm font-medium text-neutral-900">{m.label}</span>
          {unit && <span className="ml-2 font-mono text-[11px] text-neutral-500">{unit}</span>}
        </span>
        <span className="ml-auto flex shrink-0 items-center self-center">
          <Badge tone="muted">{L.linkedBadge}</Badge>
        </span>
      </div>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        <LinkedValue
          sourceKey={m.source.key}
          initial={m.notApplicable || isNotAvailable(m.value) ? L.naShort : current}
          unit={unit}
          href={`#q-${m.source.itemId}`}
          locale={locale}
          labels={{ empty: L.linkedEmpty, notAvailable: L.naShort, from: L.linkedFrom(from) }}
        />
      </div>
    </li>
  );
}

function QuestionRow({
  question: q, funds, locale, currency, missing, group = null, specify = null, absorbed = [], questionByKey, people, reviews, unitName, prefill, L,
}: {
  prefill: Record<string, string>;
  /** Abhakliste darunter, als Dropdown in dieser Zeile (CHECK_GROUPS). */
  group?: { options: PortalQuestion[]; specify: PortalQuestion | null } | null;
  /** „If Other - Please specify" — in der rechten Spalte dieser Zeile. */
  specify?: PortalQuestion | null;
  /** In dieser Zeile mitgerenderte Fragen — Sprungziele für „erste offene Frage". */
  absorbed?: PortalQuestion[];
  question: PortalQuestion; funds: PortalFund[]; locale: Locale; currency: string | null;
  people: Map<string, string> | null;
  reviews: ValueReviewRow[];
  unitName: string;
  questionByKey: Map<string, QuestionRef>;
  /** „first": erste offene Frage nach „Submit survey" (kräftig), „other": weitere (dezent). */
  missing?: "first" | "other";
  L: Text;
}) {
  const shared = isShared(q, funds);
  const { item, metric, value } = q;
  // Schritt 2: keine Sperre nach Freigabe — eine Korrektur wird beim Einreichen zur neuen Version.
  // Prüfungen je VC zu diesem Wert: aktuelle Version zählt; ältere nur als Hinweis.
  const valueReviews = value ? reviews.filter((r) => r.value_id === value.id) : [];
  const latestByTenant = new Map<string, ValueReviewRow>();
  for (const r of valueReviews) if (!latestByTenant.has(r.tenant_id)) latestByTenant.set(r.tenant_id, r);
  const onCurrent = valueReviews.filter((r) => r.current_version_no !== null && r.version_no === r.current_version_no);
  const askingTenants = [...new Set(q.askedBy.map((f) => f.managerName).filter((n): n is string => Boolean(n)))];
  const anyRejected = onCurrent.some((r) => r.decision === "rejected");
  const allApproved = askingTenants.length > 0 && askingTenants.every((t) => onCurrent.some((r) => r.tenant_name === t && r.decision === "approved"));
  const shownStatus: ValueStatus =
    item.status === "draft" ? "draft" : anyRejected ? "rejected" : allApproved ? "approved" : item.status === "approved" || item.status === "rejected" ? "submitted" : item.status;
  const rejected = shownStatus === "rejected";
  const unit = unitLabel(metric.unit, currency, L);
  const shown = { unit };
  const suggestion = item.suggested_value ? formatValue(item.suggested_value as never, shown, locale) : null;
  const current = value ? formatValue(value, shown, locale) : null;
  // Gilt die Rechenregel hier nicht (Eingänge nicht abgefragt), ist es ein normales Eingabefeld.
  const formula = q.formulaOff ? null : parseFormula(metric.formula);
  // „copy": je nach Auswahl oben übernommen (gekoppelt) oder normales Eingabefeld.
  const copy = formula?.op === "copy" ? formula : null;
  const linked = copy ? questionByKey.get(copy.when.key)?.choice === copy.when.equals : false;
  const copyCode = copy ? (questionByKey.get(copy.of[0])?.code ?? "") : "";
  const note = formula && !copy ? null : notePlaceholder(noteKind(metric.value_type, q.section, metric.key), locale);
  const naAllowed = !q.notApplicable && notAvailableAllowed(metric.key, Boolean(formula) && !copy);
  const ownReason = !q.dependsOn
    ? ""
    : q.dependsOn.activeWhen === "choice"
      ? L.notApplicableChoice(q.dependsOn.code)
      : q.dependsOn.activeWhen === "no"
        ? L.notApplicableYes(q.dependsOn.code)
        : q.dependsOn.activeWhen === "nonzero"
          ? L.notApplicableZero(q.dependsOn.code)
          : L.notApplicable(q.dependsOn.code);

  return (
    <li
      id={`q-${item.id}`}
      className={`scroll-mt-28 px-5 py-4 ${rejected ? "bg-red-50/40" : ""} ${missing === "first" ? "bg-amber-50 ring-2 ring-inset ring-amber-300" : missing === "other" ? "bg-amber-50/50" : ""} ${q.notApplicable ? "opacity-50" : ""}`}
      data-depends-on={q.dependsOn?.key}
      data-active-when={q.dependsOn?.activeWhen}
      data-disabled-when={q.dependsOn?.disabledWhen ? JSON.stringify(q.dependsOn.disabledWhen) : undefined}
      data-link-switch={copy?.when.key}
      data-link-equals={copy?.when.equals}
      data-link-source={copy?.of[0]}
      data-linked={copy ? (linked ? "1" : "0") : undefined}
    >
      <input type="hidden" name="item_ids" value={item.id} />
      {q.alsoAsked.length > 0 && (
        <input type="hidden" name={`a_${item.id}`} value={q.alsoAsked.map((o) => o.id).join(",")} />
      )}
      {absorbed.map((a) => (
        <span key={a.item.id} id={`q-${a.item.id}`} className="block scroll-mt-28" />
      ))}

      {/* Code | Fragetext (bricht um, Einheit direkt dahinter) | N/A + Status rechts oben. */}
      <div className="flex items-baseline gap-2">
        {q.code && <code className="shrink-0 font-mono text-[11px] text-neutral-400">{q.code}</code>}
        <span className="min-w-0 flex-1">
          <span className="text-sm font-medium text-neutral-900">{metric.name}</span>
          {unit && (
            <span className="ml-2 font-mono text-[11px] text-neutral-500" data-unit-template={metric.unit?.includes(CURRENCY_TOKEN) ? metric.unit : undefined}>
              {unit}
            </span>
          )}
          {funds.length > 1 && (
            <span className="ml-2">
              {shared ? (
                <Badge tone="muted">{L.allFunds}</Badge>
              ) : (
                <Badge tone="blue">{L.only(q.askedBy.map((f) => f.name).join(", "))}</Badge>
              )}
            </span>
          )}
        </span>
        {/* Rechts bündig, unabhängig von der Länge der Frage: N/A (wo erlaubt) und Status. */}
        <span className="ml-auto flex shrink-0 items-center gap-1.5 self-center">
          {naAllowed && (
            <span data-when-open={copy ? "" : undefined} hidden={linked}>
              <NotAvailableToggle
                itemId={item.id}
                defaultChecked={isNotAvailable(value)}
                reasonRequired={notAvailableNeedsReason(metric.key)}
                labels={{ short: L.naShort, title: L.naLabel, reason: L.naReason }}
              />
            </span>
          )}
          {q.notApplicable ? (
            <Badge tone="muted">{L.notApplicableBadge}</Badge>
          ) : q.preview ? (
            <>
              <Badge tone={PREVIEW_STATES[q.preview.state].tone}>{PREVIEW_STATES[q.preview.state].label}</Badge>
              {q.preview.reviewHref && (
                <Link href={q.preview.reviewHref} className="text-xs text-neutral-600 underline-offset-2 hover:underline">
                  Review
                </Link>
              )}
            </>
          ) : (
            <Badge tone={shownStatus === "draft" && value ? "green" : STATUS_TONES[shownStatus]}>
              {shownStatus === "draft" && value ? L.statusSaved : L.status[shownStatus]}
            </Badge>
          )}
        </span>
      </div>

      {missing && <p className="mt-1 text-xs font-medium text-amber-700">{L.missingRow}</p>}
      {q.guidance && <p className="mt-1 text-xs leading-relaxed text-neutral-500">{q.guidance}</p>}
      {(q.help || formula) && (
        <HelpToggles
          definition={q.help?.definition ?? null}
          guidance={q.help?.guidance ?? null}
          links={q.help?.links ?? []}
          calculation={formula && !copy ? calculationLines(formula, questionByKey) : null}
          labels={{ definition: L.helpDefinition, guidance: L.helpToggle, links: L.helpLinks, calculation: L.helpCalc }}
        />
      )}
      {q.dependsOn && (
        <p
          className="mt-1 text-xs text-neutral-500"
          data-na-note
          data-own-text={ownReason}
          hidden={!q.notApplicable}
        >
          {q.notApplicable && q.notApplicable !== q.dependsOn.code
            ? L.notApplicableChoice(q.notApplicable) // über die Kette entfallen (4.2.2.5 → 4.2.2.4 → 4.2.2.4.1)
            : ownReason}
        </p>
      )}

      {(
        // Zwei gleich breite, gleich hohe Spalten je Frage — unabhängig vom
        // Datentyp. Vorher hatte jeder Typ seine eigene Breite (w-40 … w-96),
        // und nebeneinanderstehende Felder wirkten wie zufällig gesetzt.
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {formula && (
            <div data-when-linked={copy ? "" : undefined} hidden={Boolean(copy) && !linked}>
              <CalculatedValue
                metricKey={metric.key}
                formula={formula}
                initial={copy && !linked ? null : (value?.value_number ?? null)}
                initialNote={value?.source === "calculated" ? value.note : null}
                unit={unit}
                unitTemplate={metric.unit?.includes(CURRENCY_TOKEN) ? metric.unit : null}
                codes={Object.fromEntries(formula.of.map((k) => [k, questionByKey.get(k)?.code ?? k]))}
                labels={{
                  calculated: copy ? L.copyFrom(copyCode) : L.calculated,
                  missing: copy
                    ? L.copyMissing(copyCode)
                    : L.calcMissing(calcWhere(formula, questionByKey.get(metric.key)?.position ?? 0, questionByKey)),
                  partial: L.calcPartial,
                  excludes: L.calcExcludes,
                  notAvailable: L.calcNotAvailable,
                  negative: L.calcNegative,
                  numberLocale: locale === "en" ? "en-GB" : "de-DE",
                  locale,
                }}
              />
            </div>
          )}
          {group && (
            <CheckDropdown
              parentItemId={item.id}
              parentKey={metric.key}
              initial={(rawValue(q, locale) as "ja" | "nein" | "") || ""}
              options={group.options.map((o) => ({
                itemId: o.item.id,
                alsoAsked: o.alsoAsked.map((x) => x.id).join(","),
                metricKey: o.metric.key,
                label: o.metric.name,
                checked: o.value?.value_bool === true,
              }))}
              specify={
                group.specify
                  ? {
                      itemId: group.specify.item.id,
                      alsoAsked: group.specify.alsoAsked.map((x) => x.id).join(","),
                      label: group.specify.metric.name,
                      value: rawValue(group.specify, locale),
                      otherKey: group.specify.dependsOn!.key,
                    }
                  : null
              }
              disabled={Boolean(q.notApplicable)}
              labels={{ placeholder: L.noAnswer, none: L.noneOfThese }}
            />
          )}
          {!group && (!formula || copy) && (
            <div data-when-open={copy ? "" : undefined} hidden={linked}>
              <ValueInput
                question={q}
                defaultValue={
                  copy && value?.source === "calculated"
                    ? ""
                    : rawValue(q, locale) ||
                      (q.fundCalc && q.fundCalc.value !== null ? formatNumber(q.fundCalc.value, locale) : "") ||
                      prefill[metric.key] ||
                      (PREFILL_UNIT_NAME.has(metric.key) ? unitName : "")
                }
                unit={unit}
                locale={locale}
                L={L}
              />
              {SHOW_IN_MILLIONS.has(metric.key) && (
                <MillionsHint
                  metricKey={metric.key}
                  unit={unitLabel("m (currency)", currency, L) ?? "m"}
                  unitTemplate="m (currency)"
                  locale={locale}
                />
              )}
            </div>
          )}
          {specify && (
            <div
              data-depends-on={metric.key}
              data-active-when={specify.dependsOn?.activeWhen}
              className={specify.notApplicable ? "opacity-50" : ""}
            >
              <input type="hidden" name="item_ids" value={specify.item.id} />
              {specify.alsoAsked.length > 0 && (
                <input type="hidden" name={`a_${specify.item.id}`} value={specify.alsoAsked.map((o) => o.id).join(",")} />
              )}
              <label htmlFor={`in-${specify.item.id}`} className="sr-only">{specify.metric.name}</label>
              <Textarea
                id={`in-${specify.item.id}`}
                name={`v_${specify.item.id}`}
                compact
                rows={1}
                defaultValue={rawValue(specify, locale)}
                placeholder={specify.metric.name}
                disabled={Boolean(specify.notApplicable)}
                data-metric-key={specify.metric.key}
                className={ROW_CONTROL}
              />
            </div>
          )}
          {/* Ohne passendes Anmerkungsfeld bleibt die rechte Spalte leer — die
              Antwortfelder stehen trotzdem bündig untereinander. Bei „N/A" ohne
              Anmerkungsfeld erscheint hier das Begründungsfeld. */}
          {(note || (naAllowed && notAvailableNeedsReason(metric.key))) && (
            <div data-when-open={copy ? "" : undefined} hidden={linked}>
            <Textarea
              name={`n_${item.id}`}
              compact
              rows={1}
              defaultValue={value?.note ?? ""}
              placeholder={note ?? L.naReason}
              data-reason-only={note ? undefined : ""}
              hidden={!note && !isNotAvailable(value)}
              className={ROW_CONTROL}
            />
            </div>
          )}
        </div>
      )}

      {/* Belege: an jeder gespeicherten Antwort (Anhängen, Liste, Download). */}
      {!formula && !q.notApplicable && <EvidenceList valueId={value?.id ?? null} files={q.evidence ?? []} />}
      {q.fundCalc && !q.notApplicable && <FundCalcLine calc={q.fundCalc} metricKey={metric.key} unit={unit} locale={locale} />}
      {suggestion && !current && !q.fundCalc && (
        <p className="mt-1 text-[11px] text-neutral-400">
          {prefillsInput(metric.key, metric.value_type) ? L.carry(suggestion) : L.previous(suggestion)}
        </p>
      )}
      {/* Schritt 2: Entscheidung je VC („VC A: approved · VC xy: rejected – Grund"); ältere Version als Hinweis. */}
      {latestByTenant.size > 0 && (
        <p className="mt-1 text-[11px] text-neutral-500">
          {[...latestByTenant.values()].map((r, i) => (
            <span key={r.tenant_id}>
              {i > 0 && " · "}
              <span className={r.decision === "rejected" ? "text-red-700" : r.decision === "approved" && r.version_no === r.current_version_no ? "text-emerald-700" : ""}>
                {r.tenant_name}: {r.corrected ? L.correctedTo(formatValue(correctedValue(r)!, undefined, locale)) : L.status[r.decision]}
                {r.comment ? ` – ${r.comment}` : ""}
                {r.current_version_no !== null && r.version_no < r.current_version_no ? ` (v${r.version_no}, v${r.current_version_no} ${L.pendingReview})` : ""}
              </span>
            </span>
          ))}
        </p>
      )}
      {/* Nur „ESG survey" für Admins/VC: wer zuletzt gespeichert hat bzw. wem die Frage zugewiesen ist. */}
      {people && value ? (
        <p className="mt-1 text-[11px] text-neutral-400">
          {value.source === "calculated"
            ? L.calculatedAt(when(value.updated_at, locale))
            : L.answeredBy(people.get(value.updated_by ?? "") ?? null, when(value.updated_at, locale))}
        </p>
      ) : people && (item.assignee_id || item.assignee_department) ? (
        <p className="mt-1 text-[11px] text-neutral-400">
          {L.assignedTo(people.get(item.assignee_id ?? "") ?? item.assignee_department ?? "")}
        </p>
      ) : null}
    </li>
  );
}

/**
 * Fund & GP survey: Hinweis unter einer Frage aus der Fondsrechnung (TODO 36).
 * Standard ist der Rechenwert; eine abweichende Eingabe überschreibt ihn,
 * „Back to calculation" verwirft sie (Formular-Knopf, recalc=<Schlüssel>).
 */
function FundCalcLine({
  calc, metricKey, unit, locale,
}: { calc: NonNullable<PortalQuestion["fundCalc"]>; metricKey: string; unit: string | null; locale: Locale }) {
  const shown = calc.value === null ? null : `${formatNumber(calc.value, locale)}${unit ? ` ${unit}` : ""}`;
  return (
    <div className={`mt-1.5 rounded-md border px-2.5 py-1.5 text-[11px] leading-relaxed ${calc.overridden ? "border-amber-200 bg-amber-50 text-amber-900" : "border-neutral-200 bg-neutral-50 text-neutral-600"}`}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {calc.overridden ? (
          <span>
            <span className="font-medium">Overridden by your entry.</span> Calculation from Portfolio &amp; Scope: {shown}
          </span>
        ) : shown ? (
          <span>
            <span className="font-medium">Calculated from Portfolio &amp; Scope:</span> {shown}. Type a different value to override it.
          </span>
        ) : (
          <span>{calc.explanation}</span>
        )}
        {calc.overridden && (
          <button
            type="submit"
            name="recalc"
            value={metricKey}
            formNoValidate
            className="rounded border border-amber-300 bg-white px-1.5 py-0.5 font-medium text-amber-900 hover:bg-amber-100"
          >
            Back to calculation
          </button>
        )}
      </div>
      {shown && (
        <details className="mt-1">
          <summary className="cursor-pointer select-none text-neutral-500 hover:text-neutral-800">How it&apos;s calculated</summary>
          <p className="mt-1 text-neutral-600">{calc.explanation}</p>
        </details>
      )}
    </div>
  );
}

/** Vorbelegung: erfasster Wert, sonst der Vorschlag aus der Vorperiode. Ja/Nein bleibt intern „ja"/„nein" (parseValue versteht beides). */
function rawValue(q: PortalQuestion, locale: Locale): string {
  const v = q.value;
  if (v) {
    if (v.value_number !== null) return formatNumber(v.value_number, locale);
    if (v.value_bool !== null) return v.value_bool ? "ja" : "nein";
    if (v.value_date) return v.value_date;
    if (v.value_text) return v.value_text;
    if (typeof v.value_json === "string") return v.value_json;
  }
  const s = q.item.suggested_value as Record<string, unknown> | null;
  if (s && prefillsInput(q.metric.key, q.metric.value_type)) {
    if (typeof s.value_number === "number") return formatNumber(s.value_number, locale);
    if (typeof s.value_bool === "boolean") return s.value_bool ? "ja" : "nein";
    if (typeof s.value_date === "string") return s.value_date;
    if (typeof s.value_text === "string") return s.value_text;
    if (typeof s.value_json === "string") return s.value_json;
  }
  return "";
}

/** „08 Oct, 08:13" — Zeitpunkt der letzten Änderung, kurz. */
function when(iso: string, locale: Locale): string {
  return new Date(iso).toLocaleString(locale === "en" ? "en-GB" : "de-DE", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Einheitliche Maße für Antwort- und Anmerkungsfeld in einer Fragezeile. */
const ROW_CONTROL = "w-full min-h-9 resize-y";

/** Eingabefeld nach `metrics.value_type` — dieselbe Fallunterscheidung, die parseValue() serverseitig noch einmal macht. */
function ValueInput({
  question: q, defaultValue, unit, locale, L,
}: { question: PortalQuestion; defaultValue: string; unit: string | null; locale: Locale; L: Text }) {
  const name = `v_${q.item.id}`;
  const id = `in-${q.item.id}`;
  const label = <label htmlFor={id} className="sr-only">{q.metric.name}</label>;

  if (q.metric.value_type === "choice" && Array.isArray(q.metric.choices)) {
    return (
      <>
        {label}
        <Select
          id={id}
          name={name}
          compact
          defaultValue={defaultValue}
          className={ROW_CONTROL}
          data-metric-key={q.metric.key}
          data-currency-source={q.metric.key === CURRENCY_METRIC ? "" : undefined}
        >
          <option value="">{L.noAnswer}</option>
          {(q.metric.choices as string[]).map((c) => (
            <option key={c} value={c}>{choiceLabel(c)}</option>
          ))}
        </Select>
      </>
    );
  }
  if (q.metric.value_type === "boolean") {
    return (
      <>
        {label}
        <Select
          id={id}
          name={name}
          compact
          defaultValue={defaultValue}
          className={ROW_CONTROL}
          data-metric-key={q.metric.key}
          data-note-if-positive={NOTE_REQUIRED_IF_POSITIVE.has(q.metric.key) ? "" : undefined}
        >
          <option value="">{L.noAnswer}</option>
          <option value="ja">{L.yes}</option>
          <option value="nein">{L.no}</option>
        </Select>
      </>
    );
  }
  if (q.metric.value_type === "text") {
    return (
      <>
        {label}
        <Textarea id={id} name={name} compact rows={1} defaultValue={defaultValue} className={ROW_CONTROL} />
      </>
    );
  }
  return (
    <>
      {label}
      <Input
        id={id}
        name={name}
        compact
        type={q.metric.value_type === "date" ? "date" : "text"}
        inputMode={q.metric.value_type === "number" ? "decimal" : undefined}
        defaultValue={defaultValue}
        data-metric-key={q.metric.key}
        data-number-locale={q.metric.value_type === "number" ? locale : undefined}
        data-note-if-positive={NOTE_REQUIRED_IF_POSITIVE.has(q.metric.key) ? "" : undefined}
        placeholder={unit ?? undefined}
        data-unit-template-placeholder={q.metric.unit?.includes(CURRENCY_TOKEN) ? q.metric.unit : undefined}
        className={ROW_CONTROL}
      />
    </>
  );
}
