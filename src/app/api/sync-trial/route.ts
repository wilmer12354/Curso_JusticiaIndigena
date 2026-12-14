import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { db, initDb } from "@/lib/db";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const trialId = typeof body.trialId === "string" ? body.trialId : "";

    await initDb();
    // Reutilizar únicamente sesiones de prueba; nunca una cuenta inscrita.
    if (trialId) {
      const existing = await db.execute({
        sql: "SELECT id, name, phone, trial_exam_done, (COALESCE(trial_exam_done,0)=1 OR EXISTS(SELECT 1 FROM progress WHERE user_id=users.id AND topic_order=1 AND attempts>0)) AS completed_trial FROM users WHERE id = ? AND status = 'prueba' LIMIT 1",
        args: [trialId],
      });
      if (existing.rows.length > 0) {
        const row = existing.rows[0];
        const trialExamDone = Number(row.completed_trial) === 1;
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
