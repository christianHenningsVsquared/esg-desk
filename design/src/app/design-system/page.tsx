// Living reference of the ESG Tool design system. Route: /design-system
// Build this page FIRST and compare it with reference/screens/*.png before migrating real screens.
import type { ReactNode } from "react";
import { Check, Download } from "lucide-react";
import {
  Button, DataTable, Field, KpiCard, Logo, PillarTag, QuestionList, QuestionRow, ScoreBar, SfdrBadge, StatusPill,
} from "@/components/esg";
import { ThemeToggle } from "./theme-toggle";

const SWATCHES: Array<[string, string]> = [
  ["surface", "bg-surface"], ["surface-raised", "bg-surface-raised"], ["surface-sunken", "bg-surface-sunken"], ["line", "bg-line"],
  ["ink", "bg-ink"], ["ink-muted", "bg-ink-muted"], ["brand", "bg-brand"], ["brand-soft", "bg-brand-soft"],
  ["pillar-e", "bg-pillar-e"], ["pillar-s", "bg-pillar-s"], ["pillar-g", "bg-pillar-g"], ["positive", "bg-positive"],
  ["caution", "bg-caution"], ["critical", "bg-critical"],
];
const SEQ = ["bg-seq-1", "bg-seq-2", "bg-seq-3", "bg-seq-4", "bg-seq-5"];
const TYPE: Array<[string, string, string]> = [
  ["display", "text-display", "Portfolio ESG Report 2026"],
  ["heading-lg", "text-heading-lg", "Fund III · Principal Adverse Impacts"],
  ["heading-md", "text-heading-md", "Scope 1 + 2 emissions"],
  ["heading-sm", "text-heading-sm", "Board diversity"],
  ["body", "text-body", "12 of 27 portfolio companies have reported Scope 3 data for FY2025."],
  ["body-sm", "text-body-sm", "Source: company questionnaire, submitted 14 Sep 2026"],
  ["label", "text-label uppercase", "PAI 1 · GHG emissions"],
  ["kpi", "text-kpi font-mono tabular-nums", "1,284.6"],
  ["data", "text-data font-mono tabular-nums", "tCO2e 412.08"],
];

type Company = { name: string; sector: string; scope12: string; score: string; tone: "positive" | "caution" | "critical"; status: string };
const COMPANIES: Company[] = [
  { name: "Northwind Robotics", sector: "Industrial automation", scope12: "412.08", score: "78", tone: "positive", status: "Complete" },
  { name: "Helio Materials", sector: "Advanced materials", scope12: "1,036.40", score: "61", tone: "caution", status: "Estimate" },
  { name: "Quanta Sense", sector: "Quantum sensing", scope12: "88.15", score: "84", tone: "positive", status: "Complete" },
  { name: "Orbit Fabrication", sector: "Space", scope12: "—", score: "—", tone: "critical", status: "Missing" },
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-4">
      <h2 className="text-heading-md text-ink">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignSystemPage() {
  return (
    <div className="min-h-screen bg-surface text-ink">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-4 border-b border-line bg-surface-raised px-4 py-3 sm:px-8">
        <div className="flex items-center gap-4">
          <Logo size={28} />
          <span className="hidden h-5 w-px bg-line sm:block" />
          <span className="text-heading-sm text-ink">Example Fund III</span>
          <SfdrBadge article={8} />
        </div>
        <ThemeToggle />
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-12 sm:px-8">
        <div className="flex flex-col gap-2">
          <div className="text-label uppercase text-ink-muted">Design system</div>
          <h1 className="text-heading-lg">ESG Tool UI reference</h1>
          <p className="max-w-[65ch] text-body text-ink-muted">Every screen is built from these tokens and components. Sample data below is illustrative.</p>
        </div>

        <Section title="Logo">
          <div className="flex flex-wrap items-center gap-6 rounded-lg border border-line bg-surface-raised p-6">
            <Logo size={40} /><Logo size={28} /><Logo variant="mark" size={40} /><Logo variant="mark" size={24} /><Logo variant="mark" size={16} />
          </div>
        </Section>

        <Section title="Colour">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {SWATCHES.map(([name, cls]) => (
              <div key={name} className="flex flex-col gap-1.5">
                <div className={`h-12 rounded-md border border-line ${cls}`} />
                <code className="font-mono text-[12px] text-ink-muted">{name}</code>
              </div>
            ))}
          </div>
          <div className="flex max-w-md flex-col gap-1.5">
            <div className="flex overflow-hidden rounded-md">{SEQ.map((c) => <div key={c} className={`h-6 flex-1 ${c}`} />)}</div>
            <div className="flex justify-between font-mono text-[12px] text-ink-muted"><span>low intensity</span><span>seq-1 … seq-5</span><span>high</span></div>
          </div>
        </Section>

        <Section title="Typography">
          <div className="flex flex-col divide-y divide-line rounded-lg border border-line bg-surface-raised">
            {TYPE.map(([name, cls, sample]) => (
              <div key={name} className="grid grid-cols-1 items-baseline gap-2 px-6 py-4 sm:grid-cols-[120px_1fr]">
                <code className="font-mono text-[12px] text-ink-muted">{name}</code>
                <span className={`${cls} min-w-0`}>{sample}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section title="Actions and status">
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" icon={<Download />}>Export PAI statement</Button>
            <Button>Save draft</Button>
            <Button variant="ghost" icon={<Check />}>Mark reviewed</Button>
            <Button variant="danger">Remove company</Button>
            <Button variant="primary" size="sm">Send</Button>
            <Button disabled>Disabled</Button>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <StatusPill tone="positive">Complete</StatusPill>
            <StatusPill tone="caution">Estimate</StatusPill>
            <StatusPill tone="critical">Exclusion hit</StatusPill>
            <StatusPill tone="neutral">Not started</StatusPill>
            <PillarTag pillar="E" /><PillarTag pillar="S" /><PillarTag pillar="G" />
            <SfdrBadge article={6} /><SfdrBadge article={8} /><SfdrBadge article={9} />
          </div>
        </Section>

        <Section title="Example: portfolio dashboard">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <KpiCard label="Scope 1 + 2 emissions" value="1,284.6" unit="tCO2e" delta={-8.4} better="down" note="vs FY2024" trend={[1620, 1580, 1490, 1402, 1284]} />
            <KpiCard label="Carbon footprint" value="38.2" unit="tCO2e / €M" delta={-3.1} better="down" note="vs FY2024" trend={[44, 42, 40.5, 39.4, 38.2]} />
            <KpiCard label="Female board members" value="27" unit="%" delta={4} better="up" note="vs FY2024" trend={[18, 19, 22, 23, 27]} />
          </div>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <DataTable<Company>
              caption="Portfolio companies"
              rows={COMPANIES}
              getRowKey={(r) => r.name}
              columns={[
                { key: "name", label: "Company" },
                { key: "sector", label: "Sector", muted: true },
                { key: "scope12", label: "Scope 1+2 (tCO2e)", align: "right" },
                { key: "score", label: "ESG score", align: "right" },
                { key: "status", label: "Data status", render: (r) => <StatusPill tone={r.tone}>{r.status}</StatusPill> },
              ]}
            />
            <div className="flex flex-col gap-4 rounded-lg border border-line bg-surface-raised p-6">
              <h3 className="text-heading-sm">Score by pillar</h3>
              <ScoreBar label="Environmental" pillar="E" value={72} target={80} />
              <ScoreBar label="Social" pillar="S" value={64} target={60} />
              <ScoreBar label="Governance" pillar="G" value={81} target={75} />
              <p className="text-body-sm text-ink-muted">Ticks mark the fund&apos;s FY2026 targets.</p>
            </div>
          </div>
        </Section>

        <Section title="Example: PAI questionnaire">
          <QuestionList>
            <QuestionRow code="PAI 1" pillar="E" question="GHG emissions (Scope 1, 2 and 3)" source="Company questionnaire · 14 Sep 2026" status="complete" />
            <QuestionRow code="PAI 4" pillar="E" question="Exposure to companies active in the fossil fuel sector" source="Exclusion screening" status="complete" />
            <QuestionRow code="PAI 12" pillar="S" question="Unadjusted gender pay gap" source="Sector average used" status="estimate" />
            <QuestionRow code="PAI 13" pillar="G" question="Board gender diversity" source="No submission yet" status="missing" />
          </QuestionList>
          <div className="grid max-w-2xl grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Scope 1 emissions" unit="tCO2e" defaultValue="412.08" hint="GHG Protocol, FY2025" />
            <Field label="Energy consumption" unit="MWh" defaultValue="-12" error="Enter a value of 0 or more." />
          </div>
        </Section>
      </main>
    </div>
  );
}
