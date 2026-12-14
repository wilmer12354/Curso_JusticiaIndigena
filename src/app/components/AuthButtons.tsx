"use client";

import { deduplicatedFetch } from "@/lib/api-client";

import { signInWithPopup } from "firebase/auth";
import { auth, googleProvider } from "@/lib/firebase";
import { useRouter } from "next/navigation";
import { UserPlus, LogIn, X, Sparkles, Menu, KeyRound } from "lucide-react";
import { useState } from "react";
import Swal from "sweetalert2";
import { startFreeTrial } from "@/lib/start-free-trial";
import {
  setAuthCache,
  setPasswordSession,
  clearAuthCache,
  clearTrialSession,
  clearPasswordSession,
} from "@/lib/auth-cache";

export function AuthButtons({ layout = "default" }: { layout?: "default" | "grid" | "header" }) {
  const router = useRouter();
  const [loadingSignIn, setLoadingSignIn] = useState(false);
  const [loadingTrial, setLoadingTrial] = useState(false);
  const [loadingPassword, setLoadingPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleTryFree = async () => {
    try {
      setError(null);

      setLoadingTrial(true);
      router.prefetch("/courses/1");
      await startFreeTrial();
      router.push("/courses/1");
    } catch (err: unknown) {
      const code = err && typeof err === "object" && "code" in err ? String((err as { code: string }).code) : "";
      if (code !== "auth/popup-closed-by-user") {
        setError("Ocurrió un error al iniciar la prueba.");
      }
    } finally {
      setLoadingTrial(false);
    }
  };

  const handleSignIn = async () => {
    try {
      setError(null);
      setLoadingSignIn(true);

      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;

      const res = await deduplicatedFetch(
        `/api/user-role?email=${encodeURIComponent(user.email!)}`
      );

      if (!res.ok) {
        setError("Error al verificar tu cuenta. Inténtalo nuevamente.");
        return;
      }

      const data = await res.json();

      if (!data.exists) {
        await auth.signOut();

        const result = await Swal.fire({
          icon: "info",
          title: "Aún no tienes cuenta",
          text: "Usa «Probar gratis» para conocer el Tema 1. Después del examen podrás inscribirte.",
          confirmButtonText: "Entendido",
          showDenyButton: true,
          denyButtonText: "Probar gratis",
          background: "#111827",
          color: "#fff",
          confirmButtonColor: "#2563eb",
          denyButtonColor: "#ea580c",
        });

        if (result.isDenied) {
          handleTryFree();
        }

        return;
      }

      clearPasswordSession();
      setAuthCache({ email: user.email!, role: data.role, name: user.displayName ?? "", status: data.status });
      if (data.role === "admin") {
        router.push("/admin");
      } else {
        router.push("/courses");
      }
    } catch (err: unknown) {
      const code = err && typeof err === "object" && "code" in err ? String((err as { code: string }).code) : "";
      if (code !== "auth/popup-closed-by-user") {
        setError("Ocurrió un error al iniciar sesión.");
      }
    } finally {
      setLoadingSignIn(false);
    }
  };

  const handlePasswordSignIn = async () => {
    try {
      setError(null);

      const { value: formValues, isConfirmed } = await Swal.fire({
        icon: "info",
        title: "Iniciar sesión",
        html: `
          <div style="text-align:left">
            <p style="font-size:14px;color:#94a3b8;margin-bottom:16px;line-height:1.5">
              Ingresa con el usuario y contraseña que te asignó el administrador.
            </p>
            <label for="swal-username" style="display:block;font-size:13px;color:#cbd5e1;margin-bottom:6px;font-weight:600">Usuario</label>
            <input id="swal-username" type="text" autocomplete="username" placeholder="Ej: juanperez" style="width:100%;padding:10px 14px;border-radius:10px;border:1px solid #334155;background:#1e293b;color:#fff;font-size:14px;margin-bottom:14px;outline:none"/>
            <label for="swal-password" style="display:block;font-size:13px;color:#cbd5e1;margin-bottom:6px;font-weight:600">Contraseña</label>
            <input id="swal-password" type="password" autocomplete="current-password" placeholder="••••••••" style="width:100%;padding:10px 14px;border-radius:10px;border:1px solid #334155;background:#1e293b;color:#fff;font-size:14px;outline:none"/>
          </div>
        `,
        confirmButtonText: "Ingresar",
        showCancelButton: true,
        cancelButtonText: "Cancelar",
        background: "#111827",
        color: "#fff",
        confirmButtonColor: "#ea580c",
        cancelButtonColor: "#6b7280",
        allowOutsideClick: false,
        preConfirm: () => {
          const usernameEl = document.getElementById("swal-username") as HTMLInputElement | null;
          const passwordEl = document.getElementById("swal-password") as HTMLInputElement | null;
          const username = (usernameEl?.value ?? "").trim();
          const password = passwordEl?.value ?? "";
          if (!username) {
            Swal.showValidationMessage("Por favor ingresa tu usuario.");
            return false;
          }
          if (!password) {
            Swal.showValidationMessage("Por favor ingresa tu contraseña.");
            return false;
          }
          return { username, password };
        },
      });

      if (!isConfirmed || !formValues) return;

      setLoadingPassword(true);

      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formValues),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error ?? "No se pudo iniciar sesión. Inténtalo de nuevo.");
        return;
      }

      if (data.role === "admin") {
        setError("Esta cuenta no puede iniciar sesión aquí.");
        return;
      }

      clearAuthCache();
      clearTrialSession();
      try {
        await auth.signOut();
      } catch {
        // no firebase session
      }

      setPasswordSession({
        id: data.id,
        username: data.username,
        name: data.name || data.username,
        role: data.role,
        status: data.status,
        mustChangePassword: Boolean(data.mustChangePassword),
      });

      if (data.mustChangePassword) {
        router.push("/cambiar-contrasenia");
      } else {
        router.push("/courses");
      }
    } catch {
      setError("Ocurrió un error al iniciar sesión.");
    } finally {
      setLoadingPassword(false);
    }
  };

  const handleSignUp = () => {
    router.push("/register");
  };

  const busy = loadingSignIn || loadingTrial || loadingPassword;

  const menuActions = [
    {
      id: "btn-try-free",
      label: loadingTrial ? "Iniciando..." : "Probar gratis",
      onClick: handleTryFree,
      icon: Sparkles,
      primary: true,
      fullWidth: true,
    },
    {
      id: "btn-signup",
      label: "Inscribirme",
      onClick: handleSignUp,
      icon: UserPlus,
      primary: false,
      fullWidth: true,
    },
    {
      id: "btn-signin",
      label: loadingSignIn ? "Verificando..." : "Iniciar sesión",
      onClick: handleSignIn,
      icon: LogIn,
      primary: false,
      fullWidth: true,
    },
    {
      id: "btn-password-signin",
      label: loadingPassword ? "Verificando..." : "Usuario y contraseña",
      onClick: handlePasswordSignIn,
      icon: KeyRound,
      primary: false,
      fullWidth: true,
    },
  ];

  const renderActionButton = (action: {
    id: string;
    label: string;
    onClick: () => void;
    icon: typeof Sparkles;
    primary: boolean;
    fullWidth: boolean;
  }) => {
    const Icon = action.icon;

    return (
      <button
        key={action.id}
        id={action.id}
        type="button"
        onClick={() => {
          action.onClick();
          setMobileMenuOpen(false);
        }}
        disabled={busy}
        onMouseEnter={() => { if (action.id === "btn-try-free") router.prefetch("/courses/1"); }}
        onFocus={() => { if (action.id === "btn-try-free") router.prefetch("/courses/1"); }}
        className={[
          "group relative overflow-hidden",
          layout === "header" ? "flex min-h-14 items-center justify-center gap-2" : "flex items-center justify-center gap-3",
          action.fullWidth ? "w-full" : "w-auto",
          layout === "header"
            ? "rounded-xl px-3 py-2.5 text-sm font-semibold leading-snug transition-all duration-300"
            : "px-5 py-3 rounded-2xl font-semibold text-base md:text-lg transition-all duration-300",
          action.primary
            ? "bg-orange-500 text-white shadow-lg shadow-primary/30 hover:scale-[1.02] hover:shadow-primary/50 active:scale-95 disabled:opacity-60"
            : "border border-white/15 bg-white/5 backdrop-blur-xl text-white hover:bg-white/10 hover:scale-[1.02] hover:border-primary/40 active:scale-95 disabled:opacity-60",
        ].join(" ")}
      >
        <span className="absolute inset-0 bg-white/10 opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
        <span className="absolute inset-0 -translate-x-full group-hover:translate-x-full transition-transform duration-1000 bg-gradient-to-r from-transparent via-white/20 to-transparent" />
        <Icon className="w-5 h-5 md:w-6 md:h-6 relative z-10 shrink-0" />
        <span className="relative z-10">{action.label}</span>
      </button>
    );
  };

  return (
    <div
      className={`flex min-w-0 flex-col items-center gap-4 animate-fade-in ${layout !== "default" ? "w-full" : ""}`}
      style={{ animationDelay: "0.4s" }}
    >
      {error && (
        <div className="flex items-center gap-3 px-5 py-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-red-400 text-sm max-w-md w-full backdrop-blur-xl">
          <X className="w-5 h-5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {layout === "default" && <div className="w-full flex justify-end md:hidden">
        <button
          type="button"
          aria-label="Abrir menú de autenticación"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          className="flex h-12 w-12 items-center justify-center rounded-xl border border-white/10 bg-white/5 text-white shadow-lg shadow-black/20 transition hover:bg-white/10"
        >
          <Menu className="h-6 w-6" />
        </button>
      </div>}

      <div className={layout === "header" ? "grid w-full min-w-0 grid-cols-2 gap-2 md:grid-cols-4 md:gap-3" : layout === "grid" ? "grid w-full min-w-0 grid-cols-1 gap-3 sm:grid-cols-2" : "hidden md:flex md:flex-row md:items-center md:justify-center md:gap-4 md:w-auto w-full"}>
        {menuActions.map(renderActionButton)}
      </div>

      {layout === "default" && mobileMenuOpen && (
        <div className="flex w-full flex-col gap-3 md:hidden">
          {menuActions.map(renderActionButton)}
        </div>
      )}
    </div>
  );
}
