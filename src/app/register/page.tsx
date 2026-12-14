"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, signInWithPopup } from "firebase/auth";
import { auth, googleProvider } from "@/lib/firebase";
import Swal from "sweetalert2";
import { Shield, User, CreditCard, CheckCircle, ArrowLeft, X, Upload, Download } from "lucide-react";
import { setAuthCache, getTrialSession, clearTrialSession, clearPasswordSession } from "@/lib/auth-cache";
import { PRICE_TOTAL } from "@/lib/pricing";
import { validateRegistration, validateRegistrationFiles } from "@/lib/registration";
import { prepareRegistrationFile } from "@/lib/prepare-registration-file";
import Image from "next/image";
import Link from "next/link";

const RECEIPT_ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

type PaymentMonths = 3;

export default function RegisterPage() {
  const router = useRouter();
  const submittingRef = useRef(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [age, setAge] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [educationLevel, setEducationLevel] = useState("");
  const [address, setAddress] = useState("");

  const [step, setStep] = useState<"form" | "loading">("form");
  const [error, setError] = useState<string | null>(null);

  const [nameError, setNameError] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [ageError, setAgeError] = useState("");
  const [jobTitleError, setJobTitleError] = useState("");
  const [educationLevelError, setEducationLevelError] = useState("");
  const [addressError, setAddressError] = useState("");
  const [hasPaid, setHasPaid] = useState(false);
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [receiptError, setReceiptError] = useState("");
  const [preparingReceipt, setPreparingReceipt] = useState(false);
  const [preparingPhoto, setPreparingPhoto] = useState(false);

  const [certificatePhotoFile, setCertificatePhotoFile] = useState<File | null>(null);
  const [certificatePhotoPreviewUrl, setCertificatePhotoPreviewUrl] = useState<string | null>(null);
  const [certificatePhotoError, setCertificatePhotoError] = useState("");
  const [paymentMonths] = useState<PaymentMonths>(3);
  const [accessCheck, setAccessCheck] = useState<"loading" | "allowed">("loading");

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (submittingRef.current) return;
      if (!firebaseUser?.email) {
        setAccessCheck("allowed");
        return;
      }

      try {
        const res = await fetch(`/api/user-role?email=${encodeURIComponent(firebaseUser.email)}`);
        if (!res.ok) {
          setAccessCheck("allowed");
          return;
        }
        const data = await res.json();
        if (!data.exists) {
          setAccessCheck("allowed");
          return;
        }
        if (data.role === "admin") {
          router.push("/admin");
          return;
        }
        if (data.status === "prueba" && !data.trialExamDone) {
          setAccessCheck("allowed");
          return;
        }
        if (data.status === "activo") {
          router.push("/courses");
          return;
        }
        setAccessCheck("allowed");
      } catch {
        setAccessCheck("allowed");
      }
    });
    return () => unsubscribe();
  }, [router]);

  const totalBs = PRICE_TOTAL;

  useEffect(() => {
    return () => {
      if (receiptPreviewUrl) URL.revokeObjectURL(receiptPreviewUrl);
    };
  }, [receiptPreviewUrl]);

  useEffect(() => {
    return () => {
      if (certificatePhotoPreviewUrl) URL.revokeObjectURL(certificatePhotoPreviewUrl);
    };
  }, [certificatePhotoPreviewUrl]);

  const onReceiptChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setReceiptError("");
    setReceiptFile(null);
    setReceiptPreviewUrl(null);
    if (!file) return;
    setPreparingReceipt(true);
    try {
      const prepared = await prepareRegistrationFile(file, "receipt");
      setReceiptFile(prepared);
      if (prepared.type.startsWith("image/")) setReceiptPreviewUrl(URL.createObjectURL(prepared));
    } catch (error) {
      setReceiptError(error instanceof Error ? error.message : "No se pudo preparar el comprobante.");
      input.value = "";
    } finally {
      setPreparingReceipt(false);
    }
  };

  const onCertificatePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.currentTarget;
    const file = input.files?.[0];
    setCertificatePhotoError("");
    setCertificatePhotoFile(null);
    setCertificatePhotoPreviewUrl(null);
    if (!file) return;
    setPreparingPhoto(true);
    try {
      const prepared = await prepareRegistrationFile(file, "photo");
      setCertificatePhotoFile(prepared);
      setCertificatePhotoPreviewUrl(URL.createObjectURL(prepared));
    } catch (error) {
      setCertificatePhotoError(error instanceof Error ? error.message : "No se pudo preparar tu foto.");
      input.value = "";
    } finally {
      setPreparingPhoto(false);
    }
  };

  const validate = () => {
    const errors = validateRegistration({ name, phone, age, jobTitle, educationLevel, address });
    setNameError(errors.name ?? "");
    setPhoneError(errors.phone ?? "");
    setAgeError(errors.age ?? "");
    setJobTitleError(errors.jobTitle ?? "");
    setEducationLevelError(errors.educationLevel ?? "");
    setAddressError(errors.address ?? "");
    if (Object.keys(errors).length) {
      const first = Object.keys(errors)[0];
      const inputIds: Record<string, string> = { name: "reg-name", phone: "reg-phone", age: "reg-age", jobTitle: "reg-jobTitle", educationLevel: "reg-education", address: "reg-address" };
      document.getElementById(inputIds[first])?.focus();
      return false;
    }
    return true;
  };

  const handleGoogleSignUp = async () => {
    if (submittingRef.current || preparingReceipt || preparingPhoto || !validate()) return;
    const fileError = validateRegistrationFiles(receiptFile, certificatePhotoFile);
    if (fileError) { setError(fileError); return; }
    submittingRef.current = true;
    setError(null);
    setStep("loading");

    const trial = getTrialSession();
    const trialId = trial?.id ?? "";

    try {
      const result = await signInWithPopup(auth, googleProvider);
      const user = result.user;
      if (!user.email) throw new Error("Tu cuenta de Google no tiene un correo disponible.");

      const trialRes = await fetch(`/api/user-role?email=${encodeURIComponent(user.email!)}`);
      if (!trialRes.ok) throw new Error("No se pudo verificar tu cuenta. Inténtalo de nuevo.");
      const trialData = await trialRes.json();
      if (trialData.role === "admin" || trialData.status === "activo") {
        setAuthCache({ email: user.email, role: trialData.role, name: trialData.name || "", status: trialData.status });
        router.replace(trialData.role === "admin" ? "/admin" : "/courses");
        return;
      }
      let trialExamDone = Boolean(trialData.trialExamDone);
      if (!trialExamDone && trialId) {
        const sessionRes = await fetch(`/api/user-role?email=${encodeURIComponent(`${trialId}@prueba.local`)}`);
        if (!sessionRes.ok) throw new Error("No se pudo verificar tu prueba. Inténtalo de nuevo.");
        const sessionData = await sessionRes.json();
        trialExamDone = sessionData.status === "prueba" && Boolean(sessionData.trialExamDone);
      }
      const trialIncomplete = !trialExamDone;
      if (trialIncomplete) {
        const { isConfirmed } = await Swal.fire({
          icon: "question",
          title: "¿Estás seguro?",
          text: "Aún no completaste el primer tema gratis. ¿Quieres inscribirte de todas formas?",
          showCancelButton: true,
          confirmButtonText: "Sí, inscribirme",
          cancelButtonText: "Cancelar",
          background: "#111827",
          color: "#fff",
          confirmButtonColor: "#2563eb",
          cancelButtonColor: "#6b7280",
        });
        if (!isConfirmed) {
          setStep("form");
          return;
        }
      }

      const formData = new FormData();
      formData.append("id", user.uid);
      formData.append("name", (name.trim() || user.displayName) ?? "");
      formData.append("email", user.email ?? "");
      formData.append("image", user.photoURL ?? "");
      formData.append("phone", phone.trim());
      formData.append("age", age.trim());
      formData.append("jobTitle", jobTitle.trim());
      formData.append("educationLevel", educationLevel.trim());
      formData.append("address", address.trim());
      formData.append("enrollmentMonths", String(paymentMonths));
      formData.append("receipt", receiptFile!);
      formData.append("certificatePhoto", certificatePhotoFile!);
      if (trialId) formData.append("trialId", trialId);

      const res = await fetch("/api/sync-user", {
        method: "POST",
        headers: { Authorization: `Bearer ${await user.getIdToken()}` },
        body: formData,
      });

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        const msg =
          typeof errData.error === "string" ? errData.error : "Error al guardar los datos.";
        throw new Error(msg);
      }

      const data = await res.json();
      clearTrialSession();
      clearPasswordSession();
      setAuthCache({ email: user.email, role: data.role ?? "student", name: name.trim(), status: data.status });
      if (data.role !== "admin" && data.status !== "activo") {
        await Swal.fire({
          icon: "success",
          title: "¡Inscripción enviada!",
          text: `Recibimos tus datos y comprobante. El administrador revisará tu pago de ${PRICE_TOTAL} Bs para habilitar el curso completo.`,
          confirmButtonText: "Ver mi inscripción",
          background: "#111827", color: "#fff", confirmButtonColor: "#2563eb",
        });
      }
      router.replace(data.role === "admin" ? "/admin" : "/courses");
    } catch (err: unknown) {
      setStep("form");
      const code = err && typeof err === "object" && "code" in err ? String((err as { code?: string }).code) : "";
      if (code === "auth/popup-closed-by-user") return;
      const message = err instanceof Error ? err.message : "Ocurrió un error al crear la cuenta. Inténtalo de nuevo.";
      setError(message);
    } finally {
      submittingRef.current = false;
    }
  };

  if (accessCheck === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center register-page">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary" />
      </div>
    );
  }

  return (
    <main className="register-page">
      {/* Background */}
      <div className="register-bg">
        <div className="register-bg-orb orb-1" />
        <div className="register-bg-orb orb-2" />
        <div className="register-bg-orb orb-3" />
      </div>

      <div className="register-container">
        {/* Header */}
        <div className="register-header">
          <Link href="/" className="register-back-btn">
            <ArrowLeft className="w-4 h-4" />
            Volver
          </Link>
          <div className="register-logo">
            <Image
              width={48}
              height={48}
              src="/logo-cepabol.png"
              alt="Logo CEPABOL"
              className="w-12 h-12 object-contain rounded-full bg-white/10 p-1 backdrop-blur-sm"
            />
            <span className="register-logo-text">CEPABOL</span>
          </div>
        </div>

        {/* Card */}
        <form className="register-card" noValidate onSubmit={(event) => { event.preventDefault(); void handleGoogleSignUp(); }}>
          <div className="register-card-header">
            <h1 className="register-title">Inscribirme al curso</h1>
            <p className="register-subtitle">
              Completa tus datos, adjunta tu foto y el comprobante del pago único del curso completo ({PRICE_TOTAL} Bs).
            </p>
          </div>

          {/* Steps indicator */}
          <div className="register-steps">
            <div className="register-step active">
              <span className="step-num">1</span>
              <span className="step-label">Tus datos</span>
            </div>
            <div className="register-step-line" />
            <div className="register-step active">
              <span className="step-num">2</span>
              <span className="step-label">Pago</span>
            </div>
            <div className="register-step-line" />
            <div className="register-step">
              <span className="step-num">3</span>
              <span className="step-label">Cuenta</span>
            </div>
          </div>

          {/* Error */}
          {error && (
            <div className="register-error" role="alert">
              <X className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {/* SECCIÓN 1: Datos personales */}
          <section className="register-section">
            <h2 className="register-section-title">
              <User className="w-5 h-5" />
              Datos Personales
            </h2>

            <div className="register-field">
              <label htmlFor="reg-name" className="register-label">
                Nombre completo *
              </label>
              <input
                id="reg-name"
                  autoComplete="name"
                  aria-invalid={Boolean(nameError)}
                  aria-describedby={nameError ? "reg-name-error" : undefined}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Juan Carlos Mamani"
                className={`register-input ${nameError ? "input-error" : ""}`}
                disabled={step === "loading"}
              />
              {nameError && <p id="reg-name-error" className="register-field-error">{nameError}</p>}
            </div>

            <div className="register-field">
              <label htmlFor="reg-phone" className="register-label">
                Número de celular *
              </label>
              <div className="register-phone-wrapper">
                <span className="register-phone-prefix">🇧🇴 +591</span>
                <input
                  id="reg-phone"
                  autoComplete="tel-national"
                  aria-invalid={Boolean(phoneError)}
                  aria-describedby={phoneError ? "reg-phone-error" : undefined}
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                  placeholder="Ej: 79123456"
                  className={`register-input phone-input ${phoneError ? "input-error" : ""}`}
                  disabled={step === "loading"}
                  maxLength={15}
                />
              </div>
              {phoneError && <p id="reg-phone-error" className="register-field-error">{phoneError}</p>}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="register-field">
                <label htmlFor="reg-age" className="register-label">
                  Edad *
                </label>
                <input
                  id="reg-age"
                  autoComplete="off"
                  aria-invalid={Boolean(ageError)}
                  aria-describedby={ageError ? "reg-age-error" : undefined}
                  type="number"
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  placeholder="Ej: 30"
                  className={`register-input ${ageError ? "input-error" : ""}`}
                  disabled={step === "loading"}
                  min={1}
                  max={120}
                  step={1}
                />
                {ageError && <p id="reg-age-error" className="register-field-error">{ageError}</p>}
              </div>

              <div className="register-field">
                <label htmlFor="reg-jobTitle" className="register-label">
                  Cargo / Autoridad *
                </label>
                <input
                  id="reg-jobTitle"
                  autoComplete="organization-title"
                  aria-invalid={Boolean(jobTitleError)}
                  aria-describedby={jobTitleError ? "reg-jobTitle-error" : undefined}
                  type="text"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="Ej: Juez, Dirigente, Estudiante..."
                  className={`register-input ${jobTitleError ? "input-error" : ""}`}
                  disabled={step === "loading"}
                />
                {jobTitleError && <p id="reg-jobTitle-error" className="register-field-error">{jobTitleError}</p>}
              </div>
            </div>

            <div className="register-field">
              <label htmlFor="reg-education" className="register-label">
                Nivel de estudio *
              </label>
              <input
                id="reg-education"
                  autoComplete="off"
                  aria-invalid={Boolean(educationLevelError)}
                  aria-describedby={educationLevelError ? "reg-education-error" : undefined}
                type="text"
                value={educationLevel}
                onChange={(e) => setEducationLevel(e.target.value)}
                placeholder="Ej: Bachiller, Licenciatura, Maestría..."
                className={`register-input ${educationLevelError ? "input-error" : ""}`}
                disabled={step === "loading"}
              />
              {educationLevelError && <p id="reg-education-error" className="register-field-error">{educationLevelError}</p>}
            </div>

            <div className="register-field">
              <label htmlFor="reg-address" className="register-label">
                Dirección *
              </label>
              <input
                id="reg-address"
                  autoComplete="street-address"
                  aria-invalid={Boolean(addressError)}
                  aria-describedby={addressError ? "reg-address-error" : undefined}
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Ej: Calle 123, Zona Sur, Ciudad..."
                className={`register-input ${addressError ? "input-error" : ""}`}
                disabled={step === "loading"}
              />
              {addressError && <p id="reg-address-error" className="register-field-error">{addressError}</p>}
            </div>

            <div className="register-field">
              <label className="register-label">
                Foto para tu Certificado *
              </label>
              <p className="text-xs text-slate-400 mb-3 leading-relaxed">
                Esta foto aparecerá en tu certificado. Debe ser formal, preferiblemente con fondo claro y de frente (JPG, PNG o WebP, hasta 20 MB). La ajustamos automáticamente antes de enviarla.
              </p>
              <label className="register-receipt-label">
                <Upload className="w-5 h-5 text-blue-500 flex-shrink-0" />
                <span className="register-receipt-label-text">
                  <span className="font-semibold text-slate-200">Subir foto (Selfie o formal)</span>
                </span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={onCertificatePhotoChange}
                  disabled={step === "loading" || preparingPhoto}
                  className="register-receipt-input"
                />
              </label>
              {preparingPhoto && <p role="status" className="mt-3 text-sm text-amber-200">Preparando tu foto, espera un momento...</p>}
              {certificatePhotoFile && (
                <div className="mt-3 text-sm text-slate-300 flex flex-col gap-2">
                  <span className="font-medium text-emerald-400">✓ Foto lista: {certificatePhotoFile.name} ({(certificatePhotoFile.size / 1024 / 1024).toFixed(2)} MB)</span>
                  {certificatePhotoPreviewUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={certificatePhotoPreviewUrl}
                      alt="Vista previa de foto"
                      className="max-h-40 rounded-lg border border-slate-600 object-cover w-32 h-32"
                    />
                  )}
                </div>
              )}
              {certificatePhotoError && <p className="register-field-error mt-2">{certificatePhotoError}</p>}
            </div>
          </section>

          {/* SECCIÓN 2: Pago con QR */}
          <section className="register-section">
            <h2 className="register-section-title">
              <CreditCard className="w-5 h-5" />
              Pago del Curso
            </h2>

            <p className="register-google-desc" style={{ marginBottom: 14 }}>
              El curso completo tiene un costo único de <strong className="text-slate-200">{PRICE_TOTAL} Bs</strong>.
              El administrador revisará tu comprobante y al aprobarlo tendrás acceso a todo el curso.
            </p>

            <div className="register-qr-box">
              <div className="register-qr-badge">
                <CheckCircle className="w-4 h-4" />
                Pago Seguro
              </div>
              <p className="register-qr-instruction">
                Elige el método de pago que prefieras.
              </p>

              <div className="payment-options">
                <div className="payment-option">
                  <h3 className="payment-option-title">Opción 1 · Pago con QR</h3>
                  <p className="register-qr-instruction">
                    Escanea el código QR para pagar por <strong>Tigo Money o QR Simple</strong>.
                  </p>
                  <div className="register-qr-image-wrapper">
                    <Image
                      src="/qr_yala3.png"
                      alt={`Código QR para pago de ${totalBs} Bs`}
                      width={220}
                      height={220}
                      priority
                      className="register-qr-image"
                    />
                  </div>
                  <a
                    href="/qr_yala3.png"
                    download={`qr-pago-cepabol-${PRICE_TOTAL}-bs.png`}
                    className="btn btn-secondary flex items-center gap-2 hover:bg-white/5 transition-all cursor-pointer"
                    style={{ padding: "8px 16px", fontSize: 13, borderRadius: 12 }}
                  >
                    <Download className="w-4 h-4" />
                    Descargar QR
                  </a>
                </div>

                <div className="payment-option">
                  <h3 className="payment-option-title">Opción 2 · Transferencia bancaria</h3>
                  <div className="bank-card">
                    <div className="bank-row">
                      <span className="bank-label">Banco</span>
                      <span className="bank-value">Banco Unión</span>
                    </div>
                    <div className="bank-row">
                      <span className="bank-label">Nº de cuenta</span>
                      <span className="bank-value">30362060</span>
                    </div>
                    <div className="bank-row">
                      <span className="bank-label">Titular</span>
                      <span className="bank-value">DAVID TICONA BALBOA</span>
                    </div>
                    <div className="bank-row">
                      <span className="bank-label">CI</span>
                      <span className="bank-value">2448391</span>
                    </div>
                  </div>
                </div>
              </div>
              
              <p className="register-qr-note">
                Transfiere exactamente <strong className="text-slate-300">{totalBs} Bs</strong>{" "}
                (curso completo). Guarda el comprobante para adjuntarlo abajo.
              </p>
            </div>
          </section>

          {/* SECCIÓN 3: Crear cuenta con Google */}
          <section className="register-section">
            <h2 className="register-section-title">
              <Shield className="w-5 h-5" />
              Crear cuenta con Google
            </h2>
            <p className="register-google-desc">
              Al continuar con Google, tu correo electrónico se vinculará a tu cuenta de forma segura.
              Asegúrate de haber realizado el pago antes de continuar.
            </p>

            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 mb-4 bg-gray-50 dark:bg-slate-800 p-4 rounded-lg border border-gray-200 dark:border-slate-700">
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300">¿Ya realizó el pago?</span>
              <button
                type="button"
                disabled={step === "loading"}
                onClick={() => {
                  setHasPaid(true);
                  setReceiptError("");
                }}
                className={`px-4 py-2 rounded-md text-sm font-bold transition-colors ${hasPaid ? "bg-green-600 text-white" : "bg-blue-600 text-white hover:bg-blue-700"
                  }`}
              >
                {hasPaid ? "✓ Ya realicé el pago" : "Sí, ya pagué"}
              </button>
            </div>

            {hasPaid && (
              <div className="mb-4 space-y-3">
                <div className="p-3 bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300 rounded-md text-sm font-medium border border-green-200 dark:border-green-800">
                  Adjunta el comprobante que respalde <strong className="text-green-900 dark:text-green-100">{totalBs} Bs</strong> (curso completo). Opcionalmente también puedes enviarlo por WhatsApp al{" "}
                  <a href="https://wa.me/59171539769" target="_blank" rel="noopener noreferrer" className="text-green-900 dark:text-green-100 font-bold underline">71539769</a>.
                </div>
                <label className="register-receipt-label">
                  <Upload className="w-5 h-5 text-amber-500 flex-shrink-0" />
                  <span className="register-receipt-label-text">
                    <span className="font-semibold text-slate-200">Comprobante de pago</span>
                    <span className="text-xs text-slate-400 block mt-0.5">Fotos hasta 20 MB · PDF hasta 2.5 MB · Las fotos se ajustan automáticamente</span>
                  </span>
                  <input
                    type="file"
                    accept={RECEIPT_ACCEPT}
                    onChange={onReceiptChange}
                    disabled={step === "loading" || preparingReceipt}
                    className="register-receipt-input"
                  />
                </label>
                {preparingReceipt && <p role="status" className="text-sm text-amber-200">Preparando el comprobante, espera un momento...</p>}
                {receiptFile && (
                  <div className="text-sm text-slate-300 flex flex-col gap-2">
                    <span className="font-medium text-emerald-400">✓ Archivo listo: {receiptFile.name} ({(receiptFile.size / 1024 / 1024).toFixed(2)} MB)</span>
                    {receiptPreviewUrl && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={receiptPreviewUrl}
                        alt="Vista previa del comprobante"
                        className="max-h-40 rounded-lg border border-slate-600 object-contain w-auto"
                      />
                    )}
                    {receiptFile.type === "application/pdf" && (
                      <span className="text-slate-400">Vista previa no disponible para PDF.</span>
                    )}
                  </div>
                )}
                {receiptError && <p className="register-field-error text-sm">{receiptError}</p>}
                {!receiptFile && (
                  <p className="text-sm text-amber-200/90">Sube tu comprobante para habilitar &quot;Continuar con Google&quot;.</p>
                )}
              </div>
            )}

            {!certificatePhotoFile && (
              <p className="mb-3 text-sm text-amber-200">Recuerda adjuntar tu foto para el certificado antes de continuar.</p>
            )}
            <button
              id="btn-google-signup"
              type="submit"
              disabled={step === "loading" || preparingReceipt || preparingPhoto || !hasPaid || !receiptFile}
              className="register-google-btn"
              style={!hasPaid || !receiptFile ? { opacity: 0.5, cursor: "not-allowed" } : undefined}
            >
              {step === "loading" ? (
                <>
                  <div className="register-spinner" />
                  Creando tu cuenta...
                </>
              ) : (
                <>
                  <svg className="w-5 h-5" viewBox="0 0 24 24">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                  Continuar con Google
                </>
              )}
            </button>
          </section>
        </form>
      </div>
    </main>
  );
}
