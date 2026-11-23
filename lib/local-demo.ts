// Werkzeuge für die lokale Demo (local-demo/). Nur aktiv, wenn
//   - die App im Entwicklungsmodus läuft (next dev) und
//   - .env.local ESG_LOCAL_DEMO=1 setzt (schreibt local-demo/setup.sh).
// In jeder anderen Umgebung existieren die Knöpfe nicht, und die Aktionen
// verweigern sich zusätzlich serverseitig.
//
// Die Datenbank wird über `docker exec … psql` angesprochen, also genau den
// Container, den `supabase start` für local-demo angelegt hat. Kein neues
// npm-Paket, kein Datenbank-Passwort in der App.

import "server-only";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";

export const LOCAL_DB_CONTAINER = "supabase_db_esg-demo";

export function isLocalDemo(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ESG_LOCAL_DEMO === "1";
}

/** SQL-Datei in die lokale Demo-Datenbank einspielen. */
export async function runSqlFile(relPath: string): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!isLocalDemo()) return { ok: false, message: "Nur in der lokalen Demo verfügbar." };
  const sql = await readFile(path.join(process.cwd(), relPath), "utf8");
  return new Promise((resolve) => {
    const p = spawn("docker", [
      "exec", "-i", LOCAL_DB_CONTAINER,
      "psql", "-q", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres",
    ]);
    let err = "";
    p.stderr.on("data", (d) => (err += String(d)));
    p.on("error", (e) =>
      resolve({ ok: false, message: `Docker nicht erreichbar (${e.message}). Läuft Docker Desktop?` }),
    );
    p.on("close", (code) => {
      if (code === 0) resolve({ ok: true });
      else {
        const lines = err.split("\n").filter((l) => /ERROR|FATAL|Error/.test(l));
        resolve({ ok: false, message: (lines.slice(-2).join(" ") || err.slice(-300) || `psql exit ${code}`).trim() });
      }
    });
    p.stdin.end(sql);
  });
}
