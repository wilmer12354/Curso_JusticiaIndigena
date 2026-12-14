import { NextResponse } from "next/server";
import type { InStatement } from "@libsql/client";
import { db, initDb } from "@/lib/db";
import { adminAuth } from "@/lib/firebase-admin";
import { saveRegistrationReceipt, deletePublicComprobanteIfExists, saveCertificatePhoto } from "@/lib/comprobantes";
import { PRICE_TOTAL } from "@/lib/pricing";
import { validateRegistration, validateRegistrationFiles } from "@/lib/registration";

type ParsedBody = {
  id: string;
  name: string;
  email: string;
  image: string;
  phone: string;
  age: string;
  jobTitle: string;
  educationLevel: string;
  address: string;
  enrollmentMonths: number;
  receiptFile: File | null;
  certificatePhotoFile: File | null;
  trialId: string;
};

async function parseRequest(request: Request): Promise<ParsedBody> {
  const ct = request.headers.get("content-type") || "";

  if (ct.includes("multipart/form-data")) {
    const form = await request.formData();
    const r = form.get("receipt");
    const receiptFile = r instanceof File && r.size > 0 ? r : null;
    const c = form.get("certificatePhoto");
    const certificatePhotoFile = c instanceof File && c.size > 0 ? c : null;
    return {
      id: String(form.get("id") ?? "").trim(),
      name: String(form.get("name") ?? "").trim(),
      email: String(form.get("email") ?? "").trim(),
      image: String(form.get("image") ?? ""),
      phone: String(form.get("phone") ?? "").trim(),
      age: String(form.get("age") ?? "").trim(),
      jobTitle: String(form.get("jobTitle") ?? "").trim(),
      educationLevel: String(form.get("educationLevel") ?? "").trim(),
      address: String(form.get("address") ?? "").trim(),
      enrollmentMonths: Number(form.get("enrollmentMonths")),
      receiptFile,
      certificatePhotoFile,
      trialId: String(form.get("trialId") ?? "").trim(),
    };
  }

  const body = await request.json().catch(() => ({}));
  return {
    id: String(body.id ?? "").trim(),
    name: String(body.name ?? "").trim(),
    email: String(body.email ?? "").trim(),
    image: String(body.image ?? ""),
    phone: String(body.phone ?? "").trim(),
    age: String(body.age ?? "").trim(),
    jobTitle: String(body.jobTitle ?? "").trim(),
    educationLevel: String(body.educationLevel ?? "").trim(),
    address: String(body.address ?? "").trim(),
    enrollmentMonths: Number(body.enrollmentMonths),
    receiptFile: null,
    certificatePhotoFile: null,
    trialId: String(body.trialId ?? "").trim(),
  };
}

export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return NextResponse.json({ error: "Inicia sesión con Google para inscribirte." }, { status: 401 });

  let identity;
  try {
    identity = await adminAuth.verifyIdToken(token);
  } catch {
    return NextResponse.json({ error: "Tu sesión no es válida. Vuelve a iniciar sesión con Google." }, { status: 401 });
  }
  if (!identity.email || !identity.email_verified) {
    return NextResponse.json({ error: "Debes usar una cuenta con correo verificado." }, { status: 403 });
  }

  let receiptUrl: string | null = null;
  let photoUrl: string | null = null;
  let committed = false;
  try {
    const parsed = await parseRequest(request);
    const { name, phone, age, jobTitle, educationLevel, address, enrollmentMonths, receiptFile, certificatePhotoFile, trialId } = parsed;
    const id = identity.uid;
    const email = identity.email;
    if (parsed.id !== id || parsed.email.toLowerCase() !== email.toLowerCase()) {
      return NextResponse.json({ error: "Los datos de la cuenta no coinciden con tu sesión de Google." }, { status: 403 });
    }

    await initDb();
    const adminEmails = (process.env.ADMIN_EMAIL ?? "").split(",").map((value) => value.trim().toLowerCase()).filter(Boolean);
    const isAdmin = adminEmails.includes(email.toLowerCase());
    const existing = await db.execute({ sql: "SELECT id, role, status FROM users WHERE id = ? OR lower(email) = lower(?)", args: [id, email] });
    if (existing.rows.length > 1 || existing.rows.some((row) => row.id !== id)) {
      return NextResponse.json({ error: "Este correo ya tiene otra cuenta. Contacta al 71539769 para vincularla." }, { status: 409 });
    }
    if (existing.rows.some((row) => row.role === "admin" || row.status === "activo")) {
      return NextResponse.json({ success: true, role: existing.rows[0].role, status: existing.rows[0].status, alreadyRegistered: true });
    }


    if (!isAdmin) {
      const fieldErrors = validateRegistration({ name, phone, age, jobTitle, educationLevel, address });
      if (Object.keys(fieldErrors).length) return NextResponse.json({ error: Object.values(fieldErrors)[0], fieldErrors }, { status: 400 });
      if (enrollmentMonths !== 3) return NextResponse.json({ error: `El curso completo cuesta ${PRICE_TOTAL} Bs (pago único).` }, { status: 400 });
      const fileError = validateRegistrationFiles(receiptFile, certificatePhotoFile);
      if (fileError) return NextResponse.json({ error: fileError }, { status: 400 });
    }

    const uploaded = await Promise.allSettled([
      receiptFile ? saveRegistrationReceipt(receiptFile, name || email, id) : Promise.resolve(null),
      certificatePhotoFile ? saveCertificatePhoto(certificatePhotoFile, name || email, id) : Promise.resolve(null),
    ]);
    receiptUrl = uploaded[0].status === "fulfilled" ? uploaded[0].value : null;
    photoUrl = uploaded[1].status === "fulfilled" ? uploaded[1].value : null;
    const failedUpload = uploaded.find((upload) => upload.status === "rejected");
    if (failedUpload?.status === "rejected") throw failedUpload.reason;

    const tx = await db.transaction("write");
    let previousReceipt: string | null = null;
    let previousPhoto: string | null = null;
    let role = isAdmin ? "admin" : "student";
    let status = "pendiente";
    try {
      const reads: InStatement[] = [{ sql: "SELECT role, status, registration_receipt, certificate_photo FROM users WHERE id = ?", args: [id] }];
      if (trialId && trialId !== id) reads.push({ sql: "SELECT trial_exam_done FROM users WHERE id = ? AND status = 'prueba'", args: [trialId] });
      const [current, trial] = await tx.batch(reads);
      const row = current.rows[0];
      // Una aprobación simultánea nunca debe volver a dejar la cuenta pendiente.
      role = isAdmin ? "admin" : String(row?.role || "student");
      status = String(row?.status || "pendiente");
      if (status === "prueba") status = "pendiente";
      previousReceipt = row?.registration_receipt ? String(row.registration_receipt) : null;
      previousPhoto = row?.certificate_photo ? String(row.certificate_photo) : null;
      const writes: InStatement[] = [{
        sql: `INSERT INTO users (id, name, email, image, role, status, phone, age, job_title, education_level, address, certificate_photo, registration_receipt)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET name=excluded.name, email=excluded.email, image=excluded.image,
          role=excluded.role, status=excluded.status, phone=excluded.phone, age=excluded.age,
          job_title=excluded.job_title, education_level=excluded.education_level, address=excluded.address,
          certificate_photo=COALESCE(excluded.certificate_photo, users.certificate_photo),
          registration_receipt=COALESCE(excluded.registration_receipt, users.registration_receipt)`,
        args: [id, name, email, identity.picture || "", role, status, phone, age, jobTitle, educationLevel, address, photoUrl, receiptUrl],
      }];

      if (trialId && trialId !== id) {
        if (trial?.rows.length) {
          // Fusionar temas coincidentes en lugar de descartar el avance por una clave duplicada.
          writes.push({
            sql: `INSERT INTO progress (user_id, topic_order, score, attempts, passed, completed_at, blocked)
              SELECT ?, topic_order, score, attempts, passed, completed_at, blocked FROM progress WHERE user_id = ?
              ON CONFLICT(user_id, topic_order) DO UPDATE SET
              score=MAX(progress.score, excluded.score), attempts=MAX(progress.attempts, excluded.attempts),
              passed=MAX(progress.passed, excluded.passed), completed_at=COALESCE(progress.completed_at, excluded.completed_at),
              blocked=CASE WHEN MAX(progress.passed, excluded.passed)=1 THEN 0 ELSE MAX(progress.blocked, excluded.blocked) END`,
            args: [id, trialId],
          });
          writes.push({ sql: "UPDATE users SET trial_exam_done = MAX(COALESCE(trial_exam_done,0), ?) WHERE id = ?", args: [Number(trial.rows[0].trial_exam_done || 0), id] });
          writes.push({ sql: `INSERT INTO trial_feedback (user_id, options, created_at)
            SELECT ?, options, created_at FROM trial_feedback WHERE user_id = ?
            ON CONFLICT(user_id) DO NOTHING`, args: [id, trialId] });
          writes.push({ sql: "DELETE FROM progress WHERE user_id = ?", args: [trialId] });
          writes.push({ sql: "DELETE FROM trial_feedback WHERE user_id = ?", args: [trialId] });
          writes.push({ sql: "DELETE FROM users WHERE id = ? AND status = 'prueba'", args: [trialId] });
        }
      }

      if (!isAdmin && status !== "activo") {
        writes.push({
          sql: "UPDATE payments SET monto = ?, status = 'pendiente', payment_receipt = ?, created_at = CURRENT_TIMESTAMP WHERE user_id = ? AND cuota = 1 AND NOT EXISTS (SELECT 1 FROM payments WHERE user_id = ? AND cuota = 1 AND status = 'aprobado')",
          args: [PRICE_TOTAL, receiptUrl, id, id],
        });
        writes.push({
          sql: "INSERT INTO payments (user_id, cuota, monto, status, payment_receipt) SELECT ?, 1, ?, 'pendiente', ? WHERE NOT EXISTS (SELECT 1 FROM payments WHERE user_id = ? AND cuota = 1)",
          args: [id, PRICE_TOTAL, receiptUrl, id],
        });
      }
      await tx.batch(writes);
      await tx.commit();
      committed = true;
    } catch (error) {
      await tx.rollback();
      throw error;
    } finally {
      tx.close();
    }

    // Eliminar archivos anteriores solamente después de guardar los nuevos datos.
    await Promise.all([
      receiptUrl && previousReceipt !== receiptUrl ? deletePublicComprobanteIfExists(previousReceipt) : Promise.resolve(),
      photoUrl && previousPhoto !== photoUrl ? deletePublicComprobanteIfExists(previousPhoto) : Promise.resolve(),
    ]);
    return NextResponse.json({ success: true, role, status });
  } catch (error) {
    if (!committed) {
      await Promise.all([deletePublicComprobanteIfExists(receiptUrl), deletePublicComprobanteIfExists(photoUrl)]);
    }
    console.error("Sync User Error:", error);
    return NextResponse.json({ error: "No se pudo guardar tu inscripción. Revisa tu conexión e inténtalo de nuevo." }, { status: 500 });
  }
}
