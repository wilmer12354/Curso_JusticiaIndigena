import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { ADMIN_PAYMENTS_SQL, adminPaymentsFromRows } from "@/lib/admin-data";
import { verifyAdminRequest } from "@/lib/verify-admin";

// GET /api/admin/payments → all payments with user info
export async function GET(req: NextRequest) {
  try {
    const unauthorized = await verifyAdminRequest(req);
    if (unauthorized) return unauthorized;


    const result = await db.execute(ADMIN_PAYMENTS_SQL);
    const payments = adminPaymentsFromRows(result.rows);

    return NextResponse.json(payments);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Error al obtener pagos" }, { status: 500 });
  }
}
