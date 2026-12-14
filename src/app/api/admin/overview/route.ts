import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { verifyAdminRequest } from "@/lib/verify-admin";
import { ADMIN_USERS_SQL, ADMIN_PAYMENTS_SQL, adminUsersFromRows, adminPaymentsFromRows } from "@/lib/admin-data";

export async function GET(request: NextRequest) {
  try {
    const unauthorized = await verifyAdminRequest(request);
    if (unauthorized) return unauthorized;
    const [users, payments] = await db.batch([ADMIN_USERS_SQL, ADMIN_PAYMENTS_SQL], "read");
    return NextResponse.json({ users: adminUsersFromRows(users.rows), payments: adminPaymentsFromRows(payments.rows) });
  } catch (error) {
    console.error("Admin overview:", error);
    return NextResponse.json({ error: "No se pudo cargar el resumen." }, { status: 500 });
  }
}
