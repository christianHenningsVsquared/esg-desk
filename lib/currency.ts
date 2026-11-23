// Platzhalter in Einheiten von Beträgen: die Invest-Europe-Vorlage rechnet in
// der Berichtswährung der Firma (Frage 0.1.12), nicht in einer festen Währung.
// Die KPI-Eingabe ersetzt ihn durch die gewählte Währung („m (currency)" → „m EUR").
export const CURRENCY_TOKEN = "(currency)";

/** Metrik, deren Antwort die Berichtswährung ist (Invest Europe 0.1.12). */
export const CURRENCY_METRIC = "ie2025_pc_0_1_12";
