import { NextRequest, NextResponse } from "next/server";
import type { InStatement } from "@libsql/client";
import { db } from "@/lib/db";
import { verifyAdminRequest } from "@/lib/verify-admin";
import { deletePublicComprobanteIfExists } from "@/lib/comprobantes";
import { hashUserPassword } from "@/lib/password";

// PATCH update user (name, email, role, image, status, password)
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const unauthorized = await verifyAdminRequest(req);
    if (unauthorized) return unauthorized;

    const body = await req.json();
    const { name, email, role, image, status, password } = body;
    const { id } = await params;

    // If only status is being updated (activate/deactivate)
    if (status !== undefined && Object.keys(body).length === 1) {
      const updates: InStatement[] = [{ sql: "UPDATE users SET status = ? WHERE id = ?", args: [status, id] }];
      if (status === "activo") updates.push({
        sql: "INSERT OR IGNORE INTO progress (user_id, topic_order, score, attempts, passed, completed_at) SELECT ?, topic_order, 0, 0, 0, NULL FROM topics ORDER BY topic_order ASC LIMIT 1",
        args: [id],
      });
      await db.batch(updates, "write");

      return NextResponse.json({ success: true });
    }

    // Validar y preparar la contraseña antes de escribir; guardar todos los cambios juntos.
    if (typeof password === "string" && password.length > 0 && password.length < 6) {
      return NextResponse.json({ error: "La contraseña debe tener al menos 6 caracteres" }, { status: 400 });
    }
    const emailValue = typeof email === "string" && email.trim() ? email.trim() : null;
    const passwordHash = typeof password === "string" && password.length ? await hashUserPassword(password) : null;
    await db.execute({
      sql: "UPDATE users SET name = ?, email = ?, role = ?, image = ?, password_hash = COALESCE(?, password_hash), must_change_password = CASE WHEN ? IS NULL THEN must_change_password ELSE 1 END WHERE id = ?",
      args: [name ?? null, emailValue, role ?? "student", image ?? null, passwordHash, passwordHash, id],
    });

    return NextResponse.json({ success: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Error al actualizar usuario" }, { status: 500 });
  }
}

// DELETE user (cascading: removes related records and Blob files)
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const unauthorized = await verifyAdminRequest(req);
    if (unauthorized) return unauthorized;

    const { id } = await params;

    const [userResult, paymentsResult] = await db.batch([
      { sql: "SELECT registration_receipt, certificate_photo FROM users WHERE id = ?", args: [id] },
      { sql: "SELECT payment_receipt FROM payments WHERE user_id = ?", args: [id] },
    ], "read");
    const user = userResult.rows[0];
    const urls = new Set([user?.registration_receipt, user?.certificate_photo, ...paymentsResult.rows.map((row) => row.payment_receipt)].filter((url): url is string => typeof url === "string" && Boolean(url)));
    // Una eliminación incompleta no debe dejar huérfanos ni borrar antes los archivos.
    await db.batch([
      { sql: "DELETE FROM payments WHERE user_id = ?", args: [id] },
      { sql: "DELETE FROM progress WHERE user_id = ?", args: [id] },
      { sql: "DELETE FROM trial_feedback WHERE user_id = ?", args: [id] },
      { sql: "DELETE FROM users WHERE id = ?", args: [id] },
    ], "write");
    await Promise.all(Array.from(urls, (url) => deletePublicComprobanteIfExists(url)));

    return NextResponse.json({ success: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Error al eliminar usuario" }, { status: 500 });
  }
}
