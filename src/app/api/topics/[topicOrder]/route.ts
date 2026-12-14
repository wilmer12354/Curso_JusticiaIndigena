import { NextRequest, NextResponse } from "next/server";
import { db, initDb } from "@/lib/db";

import { paymentMaxTopicFromRows, unlockedTopicFromRows } from "@/lib/course-access";

type RouteContext = {
  params: Promise<{ topicOrder: string }>;
};

const PASSING_SCORE = 67;

export async function GET(request: NextRequest, { params }: RouteContext) {
  try {
    const { topicOrder } = await params;
    const topicOrderNumber = Number(topicOrder);
    const userId = request.nextUrl.searchParams.get("userId");
    const status = request.nextUrl.searchParams.get("status");

    if (!userId) {
      return NextResponse.json({ error: "userId es requerido" }, { status: 400 });
    }

    if (!Number.isInteger(topicOrderNumber)) {
      return NextResponse.json({ error: "Tema inválido" }, { status: 400 });
    }

    if (status !== "activo" && status !== "prueba") return NextResponse.json({ error: "Tema bloqueado" }, { status: 403 });
    if (status === "prueba" && topicOrderNumber > 1) return NextResponse.json({ error: "Inscríbete para acceder a más temas", needsEnrollment: true }, { status: 403 });
    await initDb();
    const queries = [
      { sql: "SELECT topic_order, title, description, video_url FROM topics WHERE topic_order = ? LIMIT 1", args: [topicOrderNumber] as (string | number)[] },
      { sql: "SELECT topic_order, score, attempts, passed, completed_at, blocked FROM progress WHERE user_id = ?", args: [userId] },
      { sql: "SELECT id, question, answer1, answer2, answer3, answer4, correct_answer FROM questions WHERE topic_order = ? ORDER BY id ASC", args: [topicOrderNumber] },
    ];
    if (status === "activo") queries.push({ sql: "SELECT cuota, monto, status FROM payments WHERE user_id = ? AND status = 'aprobado'", args: [userId] });
    const [topicResult, progressResult, questionResult, paymentsResult] = await db.batch(queries, "read");
    if (!topicResult.rows.length) return NextResponse.json({ error: "Tema no encontrado" }, { status: 404 });
    const paymentMaxTopic = paymentMaxTopicFromRows((paymentsResult?.rows ?? []));
    const progressRows = progressResult.rows;
    const unlockedUntil = unlockedTopicFromRows(status, paymentMaxTopic, progressRows);
    if (status === "activo" && topicOrderNumber > paymentMaxTopic) return NextResponse.json({ error: "Pago requerido", needsPayment: true, paymentMaxTopic }, { status: 403 });
    if (topicOrderNumber > unlockedUntil) return NextResponse.json({ error: "Tema bloqueado" }, { status: 403 });

    const topic = topicResult.rows[0];
    const topicProgress = progressRows.find(
      (row) => Number(row.topic_order) === topicOrderNumber
    );

    return NextResponse.json({
      topic: {
        topicOrder: Number(topic.topic_order),
        title: String(topic.title),
        description: topic.description ? String(topic.description) : "",
        videoUrl: topic.video_url ? String(topic.video_url) : "",
      },
      progress: {
        score: topicProgress ? Number(topicProgress.score ?? 0) : 0,
        attempts: topicProgress ? Number(topicProgress.attempts ?? 0) : 0,
        passed: topicProgress ? Number(topicProgress.passed ?? 0) === 1 : false,
        completedAt: topicProgress?.completed_at ? String(topicProgress.completed_at) : null,
        blocked: topicProgress ? Number(topicProgress.blocked ?? 0) === 1 : false,
      },
      questions: questionResult.rows.map((row) => ({
        id: Number(row.id),
        question: String(row.question),
        options: [
          String(row.answer1),
          String(row.answer2),
          String(row.answer3),
          String(row.answer4),
        ],
      })),
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "No se pudo obtener el tema" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest, { params }: RouteContext) {
  try {
    const { topicOrder } = await params;
    const topicOrderNumber = Number(topicOrder);

    if (!Number.isInteger(topicOrderNumber)) {
      return NextResponse.json({ error: "Tema inválido" }, { status: 400 });
    }

    const body = await request.json();
    const userId = String(body.userId ?? "");
    const status = String(body.status ?? "");
    const answers = Array.isArray(body.answers) ? body.answers : [];

    if (!userId) {
      return NextResponse.json({ error: "userId es requerido" }, { status: 400 });
    }

    if (answers.length !== 6) return NextResponse.json({ error: "Debes enviar exactamente 6 respuestas por intento." }, { status: 400 });
    if (status !== "activo" && status !== "prueba") return NextResponse.json({ error: "Tema bloqueado" }, { status: 403 });
    if (status === "prueba" && topicOrderNumber > 1) return NextResponse.json({ error: "Inscríbete para acceder a más temas", needsEnrollment: true }, { status: 403 });
    await initDb();
    const queries = [
      { sql: "SELECT topic_order, passed, blocked, attempts FROM progress WHERE user_id = ?", args: [userId] as (string | number)[] },
      { sql: "SELECT id, correct_answer FROM questions WHERE topic_order = ? ORDER BY id ASC", args: [topicOrderNumber] },
    ];
    if (status === "activo") queries.push({ sql: "SELECT cuota, monto, status FROM payments WHERE user_id = ? AND status = 'aprobado'", args: [userId] });
    const [allProgress, questionResult, paymentsResult] = await db.batch(queries, "read");
    if (status === "activo") {
      const paymentMaxTopic = paymentMaxTopicFromRows((paymentsResult?.rows ?? []));
      const unlockedUntil = unlockedTopicFromRows(status, paymentMaxTopic, allProgress.rows);
      if (topicOrderNumber > paymentMaxTopic) return NextResponse.json({ error: "Pago requerido", needsPayment: true }, { status: 403 });
      if (topicOrderNumber > unlockedUntil) return NextResponse.json({ error: "Tema bloqueado" }, { status: 403 });
    }
    const currentProgress = { rows: allProgress.rows.filter((row) => Number(row.topic_order) === topicOrderNumber) };
    const isBlocked = currentProgress.rows.length > 0 && Number(currentProgress.rows[0].blocked) === 1;
    if (isBlocked) {
      return NextResponse.json({
        error: "Has reprobado este tema 3 veces. Escribe al administrador para que lo desbloquee.",
        blocked: true,
      }, { status: 403 });
    }

    const currentAttempts = currentProgress.rows.length > 0 ? Number(currentProgress.rows[0].attempts) : 0;

    const allTopicQuestions = questionResult.rows.map((row) => ({
      id: Number(row.id),
      correctAnswer: Number(row.correct_answer),
    }));

    if (allTopicQuestions.length === 0) {
      return NextResponse.json(
        { error: "Este tema no tiene preguntas para evaluar." },
        { status: 400 }
      );
    }

    const answersMap = new Map<number, number>();
    const validQuestionIds = new Set(allTopicQuestions.map((question) => question.id));

    for (const answer of answers) {
      const questionId = Number(answer?.questionId);
      const selectedAnswer = Number(answer?.selectedAnswer);
      if (
        Number.isInteger(questionId) &&
        validQuestionIds.has(questionId) &&
        Number.isInteger(selectedAnswer) &&
        selectedAnswer >= 1 &&
        selectedAnswer <= 4
      ) {
        answersMap.set(questionId, selectedAnswer);
      }
    }

    if (answersMap.size !== 6) {
      return NextResponse.json(
        { error: "Las respuestas enviadas no son válidas para este tema." },
        { status: 400 }
      );
    }

    let correctAnswers = 0;

    for (const [questionId, selected] of answersMap.entries()) {
      const question = allTopicQuestions.find((item) => item.id === questionId);
      if (!question) {
        continue;
      }

      if (selected === question.correctAnswer) {
        correctAnswers += 1;
      }
    }

    const totalQuestions = answersMap.size;
    const score = Math.round((correctAnswers / totalQuestions) * 100);
    const passed = score >= PASSING_SCORE;
    const completedAt = passed ? new Date().toISOString() : null;
    const newAttempts = currentAttempts + 1;
    const blocked = !passed && newAttempts >= 3 ? 1 : 0;

    const writes = [{
      sql: `
        INSERT INTO progress (user_id, topic_order, score, attempts, passed, completed_at, blocked)
        VALUES (?, ?, ?, 1, ?, ?, ?)
        ON CONFLICT(user_id, topic_order) DO UPDATE SET
          score = excluded.score,
          attempts = progress.attempts + 1,
          passed = CASE WHEN excluded.passed = 1 THEN 1 ELSE progress.passed END,
          completed_at = CASE WHEN excluded.passed = 1 THEN excluded.completed_at ELSE progress.completed_at END,
          blocked = CASE WHEN excluded.blocked = 1 THEN 1 ELSE progress.blocked END
      `,
      args: [userId, topicOrderNumber, score, passed ? 1 : 0, completedAt, blocked],
    }];

    const trialCompleted = status === "prueba" && topicOrderNumber === 1;
    if (trialCompleted) {
      writes.push({ sql: "UPDATE users SET trial_exam_done = 1 WHERE id = ?", args: [userId] });
    }
    // Guardar la nota y la finalización de la prueba en una sola operación atómica.
    await db.batch(writes, "write");

    return NextResponse.json({
      score,
      passed,
      correctAnswers,
      totalQuestions,
      blocked: blocked === 1,
      trialCompleted,
      canEnroll: trialCompleted,
      progress: {
        score,
        passed,
        blocked: blocked === 1,
      },
    });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: "No se pudo enviar el examen" },
      { status: 500 }
    );
  }
}
