import type { Row } from "@libsql/client";

export const ADMIN_USERS_SQL = "SELECT id, name, email, username, image, role, status, created_at, phone, age, job_title, education_level, address, certificate_photo, trial_exam_done FROM users WHERE role = 'student' ORDER BY created_at DESC";
export const ADMIN_PAYMENTS_SQL = `
      SELECT
        p.id,
        p.user_id,
        p.cuota,
        p.monto,
        p.status,
        p.created_at,
        p.payment_receipt AS payment_receipt,
        u.name AS user_name,
        u.email AS user_email,
        u.image AS user_image,
        u.certificate_photo AS certificate_photo,
        u.registration_receipt AS registration_receipt
      FROM payments p
      LEFT JOIN users u ON u.id = p.user_id
      ORDER BY p.created_at DESC
    `;

export function adminUsersFromRows(rows: readonly Row[]) {
  return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      username: row.username ?? null,
      image: row.image,
      role: row.role,
      status: row.status ?? "activo",
      created_at: row.created_at,
      phone: row.phone ?? "",
      age: row.age,
      job_title: row.job_title,
      education_level: row.education_level,
      address: row.address,
      certificate_photo: row.certificate_photo,
      trial_exam_done: row.trial_exam_done ?? 0,
    }));
}

export function adminPaymentsFromRows(rows: readonly Row[]) {
  return rows.map((r) => ({
      id: Number(r.id),
      userId: String(r.user_id),
      cuota: Number(r.cuota),
      monto: Number(r.monto),
      status: String(r.status),
      createdAt: r.created_at ? String(r.created_at) : null,
      paymentReceipt: r.payment_receipt != null ? String(r.payment_receipt) : null,
      userName: r.user_name ? String(r.user_name) : null,
      userEmail: r.user_email ? String(r.user_email) : null,
      userImage: r.user_image ? String(r.user_image) : null,
      certificatePhoto: r.certificate_photo ? String(r.certificate_photo) : null,
      registrationReceipt: r.registration_receipt != null ? String(r.registration_receipt) : null,
    }));
}
