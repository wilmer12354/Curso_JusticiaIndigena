"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, Sparkles } from "lucide-react";
import { startFreeTrial } from "@/lib/start-free-trial";

export function FreeTrialButton() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleClick = async () => {
    if (loading) return;
    setLoading(true);
    setError("");
    try {
      router.prefetch("/courses/1");
      await startFreeTrial();
      router.push("/courses/1");
    } catch (error) {
      setError(error instanceof Error ? error.message : "No se pudo iniciar la prueba. Inténtalo de nuevo.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mt-5">
      <button
        type="button"
        onClick={handleClick}
        disabled={loading}
        onMouseEnter={() => router.prefetch("/courses/1")}
        onFocus={() => router.prefetch("/courses/1")}
        className="inline-flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl bg-gradient-to-r from-orange-600 via-orange-500 to-amber-400 px-7 py-4 text-lg font-extrabold text-white shadow-lg shadow-orange-500/30 ring-2 ring-orange-300/60 transition hover:-translate-y-0.5 hover:shadow-xl hover:shadow-orange-500/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-amber-300 disabled:translate-y-0 disabled:cursor-wait disabled:opacity-70 sm:w-auto"
      >
        {loading ? <Loader2 className="h-6 w-6 animate-spin" /> : <Sparkles className="h-6 w-6" />}
        {loading ? "Iniciando..." : "Prueba gratis"}
        {!loading && <ArrowRight className="h-5 w-5" />}
      </button>
      <p className="mt-3 text-sm font-medium text-orange-200">Tema 1 y examen gratis · Sin registro</p>
      {error && <p role="alert" className="mt-3 text-sm text-red-300">{error}</p>}
    </div>
  );
}
