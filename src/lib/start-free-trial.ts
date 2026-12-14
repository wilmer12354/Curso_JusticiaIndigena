"use client";

import { auth } from "./firebase";
import { clearAuthCache, clearPasswordSession, getTrialSession, setTrialSession } from "./auth-cache";

/** Inicia la misma prueba anónima desde cualquier botón del sitio. */
export async function startFreeTrial(): Promise<void> {
  const trial = getTrialSession();
  const response = await fetch("/api/sync-trial", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ trialId: trial?.id }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? "No se pudo iniciar la prueba. Inténtalo de nuevo.");

  if (auth.currentUser) await auth.signOut();
  clearAuthCache();
  clearPasswordSession();
  setTrialSession({
    id: data.id,
    name: data.name,
    phone: data.phone ?? "",
    email: `${data.id}@prueba.local`,
    status: "prueba",
  });
}
