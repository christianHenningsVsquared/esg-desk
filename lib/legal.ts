// Legal texts of the app. The operator-specific part (name, address, imprint) lives in
// lib/legal-operator.ts; the privacy notice below is a generic template that names the
// operator from there. Adjust the list of service providers and regions to your own
// setup, and have your own counsel review both texts before you go live.
//
// LEGAL_REVIEWED = false shows a notice on the pages that the text is being finalised.
// Set it to true once your counsel has signed the texts off.
import { IMPRINT, OPERATOR } from "./legal-operator";
import type { LegalBlock } from "./legal-types";

export { IMPRINT, OPERATOR };
export type { LegalBlock };

export const LEGAL_REVIEWED = false;
export const LEGAL_UPDATED = "14 October 2026";

export const PRIVACY: LegalBlock[] = [
  {
    h: "1. Who is responsible",
    p: `ESG Desk is operated by ${OPERATOR.name}, ${OPERATOR.street}, ${OPERATOR.city} (“we”). For questions about your data, write to ${OPERATOR.email}.`,
  },
  {
    h: "2. What ESG Desk is",
    p: "ESG Desk collects sustainability (ESG) data from portfolio companies for their venture fund investors and turns it into regulatory and investor reports (for example the Invest Europe ESG template and the SFDR principal adverse impact statement). Access is by invitation only.",
  },
  {
    h: "3. Which data we process",
    list: [
      "Account data: name, email address, role, the organisation you belong to, and when you signed in.",
      "Answers and documents your company or fund provides in the questionnaire, including attached files. Most answers are company figures; some are aggregated figures about employees (for example headcount or gender split). Please do not upload documents with personal data that are not needed for the answer.",
      "Review and change history: who entered, changed, submitted or approved an answer and when (audit log).",
      "Emails we send through ESG Desk (invitations, sign-in links, reminders): recipient, subject and delivery status.",
      "Technical data needed to run the service securely, such as server logs with IP address and time of access.",
    ],
  },
  {
    h: "4. Why we process it and on which legal basis",
    list: [
      "To provide ESG Desk to you and your organisation (Art. 6(1)(b) GDPR, or Art. 6(1)(f) GDPR where you use it on behalf of your employer).",
      "So that investors can meet their regulatory reporting duties, for example under the EU Sustainable Finance Disclosure Regulation (Art. 6(1)(c) and (f) GDPR).",
      "To keep the service secure and to keep a traceable record of reported figures (Art. 6(1)(f) GDPR).",
    ],
  },
  {
    h: "5. Who can see your data",
    p: "A portfolio company's answers are visible to the company's own team and to the investors whose funds hold the company and asked for the data. Investors do not see each other's portfolios or reviews. We use the following service providers, bound by data processing agreements:",
    list: [
      "Supabase (database, sign-in, file storage) — data stored in the EU (Ireland).",
      "Vercel (hosting) — application runs in the EU (Frankfurt).",
      "Resend (email delivery) — EU region.",
    ],
  },
  {
    h: "6. Transfers outside the EU",
    p: "Supabase, Vercel and Resend are companies with parent entities in the United States. Where data could be accessed from outside the EU, the transfer is based on the EU Standard Contractual Clauses and, where applicable, the EU–US Data Privacy Framework.",
  },
  {
    h: "7. Cookies",
    p: "ESG Desk only uses cookies that are strictly necessary to keep you signed in. We do not use tracking or analytics cookies.",
  },
  {
    h: "8. How long we keep data",
    p: "Account data is kept while you have access and deleted when access ends, unless we must keep it longer. Reported ESG data and its change history are kept as long as the investors need them for their reporting duties and as required by law. You can ask us at any time which data we hold about you.",
  },
  {
    h: "9. Your rights",
    p: `You may request access (Art. 15 GDPR), rectification (Art. 16), erasure (Art. 17), restriction of processing (Art. 18) and data portability (Art. 20), and object to processing based on legitimate interests (Art. 21). Write to ${OPERATOR.email}. You may also lodge a complaint with a supervisory authority (Art. 77 GDPR); the authority responsible for us is the Bayerisches Landesamt für Datenschutzaufsicht (BayLDA), Promenade 18, 91522 Ansbach, Germany, www.lda.bayern.de.`,
  },
];
