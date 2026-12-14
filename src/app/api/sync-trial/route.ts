import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { db, initDb, hasCompletedTrial } from "@/lib/db";

export async function POST(request: Request) {
  try {
    await initDb();
    const body = await request.json();
    const trialId = typeof body.trialId === "string" ? body.trialId : "";

    // Reutilizar únicamente sesiones de prueba; nunca una cuenta inscrita.
    if (trialId) {
      const existing = await db.execute({
        sql: "SELECT id, name, phone, trial_exam_done FROM users WHERE id = ? AND status = 'prueba' LIMIT 1",
        args: [trialId],
      });
      if (existing.rows.length > 0) {
        const row = existing.rows[0];
        const trialExamDone = Number(row.trial_exam_done) === 1 || await hasCompletedTrial(trialId);
        return NextResponse.json({
          id: trialId,
          name: String(row.name || "Visitante"),
          phone: String(row.phone ?? ""),
          status: "prueba",
          trialExamDone,
          canEnroll: trialExamDone,
        });
      }
    }

    const id = `prueba_${randomUUID()}`;
    await db.execute({
      sql: "INSERT INTO users (id, name, email, image, role, status, phone, trial_exam_done) VALUES (?, 'Visitante', ?, '', 'student', 'prueba', '', 0)",
      args: [id, `${id}@prueba.local`],
    });
    return NextResponse.json({
      id,
      name: "Visitante",
      phone: "",
      status: "prueba",
      trialExamDone: false,
      canEnroll: false,
    });
  } catch (error) {
    console.error("Sync Trial Error:", error);
    return NextResponse.json({ error: "No se pudo iniciar la prueba. Inténtalo de nuevo." }, { status: 500 });
  }
}
