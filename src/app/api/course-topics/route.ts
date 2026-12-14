import { NextRequest, NextResponse } from "next/server";
import { db, initDb } from "@/lib/db";
import { paymentMaxTopicFromRows, unlockedTopicFromRows } from "@/lib/course-access";

export async function GET(request: NextRequest) {
  try {

    const userId = request.nextUrl.searchParams.get("userId");
    const status = request.nextUrl.searchParams.get("status");

    if (!userId) {
      return NextResponse.json({ error: "userId es requerido" }, { status: 400 });
    }

    await initDb();
    const isTrial = status === "prueba";
    const queries = [
      { sql: "SELECT topic_order, title, description, video_url FROM topics ORDER BY topic_order ASC", args: [] as (string | number)[] },
      { sql: "SELECT topic_order, score, attempts, passed, completed_at, blocked FROM progress WHERE user_id = ?", args: [userId] },
      isTrial
        ? { sql: "SELECT trial_exam_done FROM users WHERE id = ?", args: [userId] }
        : { sql: "SELECT id, cuota, monto, status, created_at FROM payments WHERE user_id = ? ORDER BY cuota ASC", args: [userId] },
    ];
    const [topicsResult, progressResult, extraResult] = await db.batch(queries, "read");
    const progressMap = new Map(progressResult.rows.map((row) => [Number(row.topic_order), row]));
    const paymentRows = isTrial ? [] : extraResult.rows;
    const paymentMaxTopic = paymentMaxTopicFromRows(paymentRows);
    const trialExamDone = isTrial && (Number(extraResult.rows[0]?.trial_exam_done) === 1 || Number(progressMap.get(1)?.attempts) > 0);
    const unlockedUntil = unlockedTopicFromRows(status, paymentMaxTopic, progressResult.rows);
    const payments = paymentRows.map((row) => ({
      id: Number(row.id), cuota: Number(row.cuota), monto: Number(row.monto),
      status: String(row.status), createdAt: row.created_at ? String(row.created_at) : null,
    }));

    const topics = topicsResult.rows.map((row, index) => {
      const topicOrder = Number(row.topic_order);
      const progress = progressMap.get(topicOrder);

      if (isTrial) {
        const unlocked = topicOrder === 1;
        return {
          id: topicOrder,
          topicOrder,
          title: String(row.title),
          description: row.description ? String(row.description) : "",
          videoUrl: row.video_url ? String(row.video_url) : "",
          unlocked,
          locked: !unlocked,
          paymentBlocked: false,
          trialLocked: topicOrder > 1,
          isCurrent: topicOrder === 1,
          score: progress ? Number(progress.score ?? 0) : 0,
          attempts: progress ? Number(progress.attempts ?? 0) : 0,
          passed: progress ? Number(progress.passed ?? 0) === 1 : false,
          blocked: progress ? Number(progress.blocked ?? 0) === 1 : false,
          completedAt: progress?.completed_at ? String(progress.completed_at) : null,
          lessons: index + 1,
        };
      }

      const withinPayment = topicOrder <= paymentMaxTopic;
      const unlocked = status === "activo" && withinPayment && topicOrder <= unlockedUntil;
      const paymentBlocked = status === "activo" && !withinPayment;

      return {
        id: topicOrder,
        topicOrder,
        title: String(row.title),
        description: row.description ? String(row.description) : "",
        videoUrl: row.video_url ? String(row.video_url) : "",
        unlocked,
        locked: !unlocked,
        paymentBlocked,
        trialLocked: false,
        isCurrent: unlocked && topicOrder === unlockedUntil,
        score: progress ? Number(progress.score ?? 0) : 0,
        attempts: progress ? Number(progress.attempts ?? 0) : 0,
        passed: progress ? Number(progress.passed ?? 0) === 1 : false,
        blocked: progress ? Number(progress.blocked ?? 0) === 1 : false,
        completedAt: progress?.completed_at ? String(progress.completed_at) : null,
        lessons: index + 1,
      };
    });

    const currentTopic = topics.find((topic) => topic.isCurrent) ?? topics.find((topic) => topic.unlocked) ?? null;

    const nextCuotaNeeded = isTrial || paymentMaxTopic > 0 ? null : 1;

    return NextResponse.json({
      topics,
      currentTopic,
      payments,
      paymentMaxTopic: isTrial ? 0 : paymentMaxTopic,
      nextCuotaNeeded,
      trialMode: isTrial,
      trialExamDone,
      canEnroll: isTrial && trialExamDone,
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "No se pudieron obtener los temas del curso" },
      { status: 500 }
    );
  }
}
