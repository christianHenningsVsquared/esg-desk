// Use in app/layout.tsx:
//   import { instrumentSans, plexMono } from "./fonts";
//   <html lang="en" className={`${instrumentSans.variable} ${plexMono.variable}`}>
import { IBM_Plex_Mono, Instrument_Sans } from "next/font/google";

export const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-instrument-sans",
  display: "swap",
});

export const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
  display: "swap",
});
