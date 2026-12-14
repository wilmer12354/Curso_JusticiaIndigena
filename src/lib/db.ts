import { createClient } from "@libsql/client";
import { CUOTA_MAX_TOPIC } from "./modulos";
import { PRICE_TOTAL } from "./pricing";

const url = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;

if (!url) {
  throw new Error("TURSO_DATABASE_URL is not defined");
}

export const db = createClient({
  url: url,
  authToken: authToken,
});

let usersInitialized = false;
let courseTablesInitialized = false;
let initPromise: Promise<void> | null = null;

export async function initDb() {
  if (usersInitialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT,
        email TEXT UNIQUE,
        image TEXT,
        role TEXT DEFAULT 'student',
        status TEXT DEFAULT 'pendiente',
        phone TEXT DEFAULT '',
        age TEXT DEFAULT '',
        job_title TEXT DEFAULT '',
        education_level TEXT DEFAULT '',
        address TEXT DEFAULT '',
        certificate_photo TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        cuota INTEGER NOT NULL,
        monto INTEGER NOT NULL DEFAULT 100,
        status TEXT DEFAULT 'pendiente',
        payment_receipt TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      );
    `);

    // Migrations for existing tables (safe - ignore if column already exists)
    const migrations = [
      "ALTER TABLE users ADD COLUMN status TEXT DEFAULT 'pendiente'",
      "ALTER TABLE users ADD COLUMN phone TEXT DEFAULT ''",
      "ALTER TABLE users ADD COLUMN registration_receipt TEXT",
      "ALTER TABLE users ADD COLUMN age TEXT DEFAULT ''",
      "ALTER TABLE users ADD COLUMN job_title TEXT DEFAULT ''",
      "ALTER TABLE users ADD COLUMN education_level TEXT DEFAULT ''",
      "ALTER TABLE users ADD COLUMN address TEXT DEFAULT ''",
      "ALTER TABLE users ADD COLUMN certificate_photo TEXT DEFAULT ''",
      "ALTER TABLE payments ADD COLUMN payment_receipt TEXT",
      "ALTER TABLE progress ADD COLUMN blocked INTEGER DEFAULT 0",
      "ALTER TABLE users ADD COLUMN trial_exam_done INTEGER DEFAULT 0",
    ];
    for (const sql of migrations) {
      try { await db.execute(sql); } catch { /* already applied */ }
    }

    usersInitialized = true;
  })();

  return initPromise;
}

/** Registra un solo pago pendiente por el curso completo. */
export async function insertEnrollmentPendingPayments(
  userId: string,
  _months: 1 | 2 | 3
): Promise<void> {
  const exists = await db.execute({
    sql: `SELECT id FROM payments WHERE user_id = ? AND cuota = ?`,
    args: [userId, 1],
  });
  if (exists.rows.length > 0) return;
  await db.execute({
    sql: `INSERT INTO payments (user_id, cuota, monto, status) VALUES (?, ?, ?, 'pendiente')`,
    args: [userId, 1, PRICE_TOTAL],
  });
}

/**
 * Returns the maximum topic order a user can access based on approved payments.
 * Pago único actual o pago completo anterior de 300 Bs → acceso completo.
 * Pagos parciales del sistema anterior (100 Bs c/u) → acceso por cuotas.
 */
export async function getPaymentMaxTopic(userId: string): Promise<number> {
  const result = await db.execute({
    sql: `SELECT cuota, monto FROM payments WHERE user_id = ? AND status = 'aprobado' ORDER BY cuota ASC`,
    args: [userId],
  });

  // Conservar el acceso de quienes pagaron el precio completo anterior.
  const hasFullPayment = result.rows.some((r) => Number(r.monto) === PRICE_TOTAL || Number(r.monto) === 300);
  if (hasFullPayment) return CUOTA_MAX_TOPIC[3];

  const approvedCuotas = new Set(result.rows.map((r) => Number(r.cuota)));

  if (approvedCuotas.has(3) || approvedCuotas.size >= 3) return CUOTA_MAX_TOPIC[3];
  if (approvedCuotas.has(2)) return CUOTA_MAX_TOPIC[2];
  if (approvedCuotas.has(1)) return CUOTA_MAX_TOPIC[1];
  return 0;
}

/** True if the user finished the free trial exam on topic 1. */
export async function hasCompletedTrial(userId: string): Promise<boolean> {
  await ensureCourseTables();

  const userResult = await db.execute({
    sql: `SELECT trial_exam_done FROM users WHERE id = ?`,
    args: [userId],
  });
  if (userResult.rows.length > 0 && Number(userResult.rows[0].trial_exam_done) === 1) {
    return true;
  }

  const progressResult = await db.execute({
    sql: `SELECT attempts FROM progress WHERE user_id = ? AND topic_order = 1`,
    args: [userId],
  });
  return progressResult.rows.length > 0 && Number(progressResult.rows[0].attempts) >= 1;
}

export async function markTrialExamDone(userId: string): Promise<void> {
  await db.execute({
    sql: `UPDATE users SET trial_exam_done = 1 WHERE id = ?`,
    args: [userId],
  });
}

export async function ensureCourseTables() {
  if (courseTablesInitialized) {
    return;
  }

  await db.execute(`
    CREATE TABLE IF NOT EXISTS topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_order INTEGER NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT,
      video_url TEXT
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      topic_order INTEGER NOT NULL,
      score REAL DEFAULT 0,
      attempts INTEGER DEFAULT 0,
      passed INTEGER DEFAULT 0,
      completed_at TEXT,
      blocked INTEGER DEFAULT 0,
      UNIQUE(user_id, topic_order)
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_order INTEGER NOT NULL,
      question TEXT NOT NULL,
      answer1 TEXT NOT NULL,
      answer2 TEXT NOT NULL,
      answer3 TEXT NOT NULL,
      answer4 TEXT NOT NULL,
      correct_answer INTEGER NOT NULL
    );
  `);

  await db.execute(`
    CREATE TABLE IF NOT EXISTS trial_feedback (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     TEXT NOT NULL UNIQUE,
      options     TEXT NOT NULL,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  courseTablesInitialized = true;
}
