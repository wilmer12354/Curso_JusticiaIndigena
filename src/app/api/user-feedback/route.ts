import { NextRequest, NextResponse } from "next/server";
import { db, ensureCourseTables } from "@/lib/db";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { userId, options } = body;

    if (typeof userId !== "string" || !userId.trim() || userId.length > 128 || !Array.isArray(options) || options.length === 0 || options.length > 6) {
      return NextResponse.json(
        { error: "userId y al menos una opción son requeridos" },
        { status: 400 }
      );
    }

    const cleanOptions = [...new Set(options
      .filter((o): o is string => typeof o === "string" && Boolean(o.trim()) && o.length <= 100)
      .map((o: string) => o.trim()))];

    if (cleanOptions.length === 0) {
      return NextResponse.json({ error: "Opciones inválidas" }, { status: 400 });
    }

    // Upsert: one row per user, options stored as JSON array
    const statement = {
      sql: `
        INSERT INTO trial_feedback (user_id, options, created_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(user_id) DO UPDATE SET
          options    = excluded.options,
          created_at = excluded.created_at
      `,
      args: [userId.trim(), JSON.stringify(cleanOptions)],
    };
    try {
      // La tabla persiste entre solicitudes; guardar directamente evita preparar todo el curso.
      await db.execute(statement);
    } catch (error) {
      if (!(error instanceof Error) || !/no such table:.*trial_feedback/i.test(error.message)) throw error;
      await ensureCourseTables();
      await db.execute(statement);
    }

    return NextResponse.json({ message: "Feedback registrado con éxito" });
  } catch (error) {
    console.error("Error al registrar feedback:", error);
    return NextResponse.json(
      { error: "No se pudo registrar el feedback" },
      { status: 500 }
    );
  }
}
