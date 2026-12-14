import { NextResponse } from "next/server";
import { db, initDb } from "@/lib/db";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const email = searchParams.get("email");

    if (!email) {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }

    await initDb();
    const accountQuery = {
      sql: "SELECT id, name, role, status, trial_exam_done, (COALESCE(trial_exam_done,0)=1 OR EXISTS(SELECT 1 FROM progress WHERE user_id=users.id AND topic_order=1 AND attempts>0)) AS completed_trial FROM users WHERE email = ?",
      args: [email],
    };
    const trialId = searchParams.get("trialId");
    const [result, trialResult] = trialId ? await db.batch([
      accountQuery,
      { sql: "SELECT (COALESCE(trial_exam_done,0)=1 OR EXISTS(SELECT 1 FROM progress WHERE user_id=users.id AND topic_order=1 AND attempts>0)) AS done FROM users WHERE id=? AND status='prueba'", args: [trialId] },
    ], "read") : [await db.execute(accountQuery), null];
    const trialSessionDone = Number(trialResult?.rows[0]?.done) === 1;

    if (result.rows.length === 0) {
      return NextResponse.json({
        exists: false,
        trialSessionDone,
        role: null,
        name: null,
        status: null,
        trialExamDone: false,
        canEnroll: false,
      });
    }

    const row = result.rows[0];
    const status = String(row.status ?? "activo");
    const trialExamDone = Number(row.completed_trial) === 1;
    const canEnroll = status === "prueba" && trialExamDone;

    return NextResponse.json({
      exists: true,
      trialSessionDone,
      name: row.name,
      role: row.role,
      status,
      trialExamDone,
      canEnroll,
    });
  } catch (error) {
    console.error("Fetch User Role Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
