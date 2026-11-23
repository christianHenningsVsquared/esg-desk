// Operator details for the imprint and the privacy notice.
// Replace every value with your own details and have the text reviewed by a lawyer
// before you go live. See LEGAL_REVIEWED in lib/legal.ts.
import type { LegalBlock } from "./legal-types";

export const OPERATOR = {
  name: "Your Company Name",
  street: "Street and number",
  city: "Postcode City, Country",
  email: "privacy@example.com",
  phone: "+00 000 0000000",
};

export const IMPRINT: LegalBlock[] = [
  { h: "Provider", p: `${OPERATOR.name}\n${OPERATOR.street}\n${OPERATOR.city}` },
  { h: "Contact", p: `Phone: ${OPERATOR.phone}\nEmail: ${OPERATOR.email}` },
  { h: "Commercial register and VAT ID", p: "Add your register entry and VAT identification number here." },
];
