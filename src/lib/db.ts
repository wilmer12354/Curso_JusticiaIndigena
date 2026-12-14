import { createClient } from "@libsql/client";
import { paymentMaxTopicFromRows } from "./course-access";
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

// El marcador persistente evita repetir CREATE/PRAGMA/ALTER en cada arranque de servidor.
const SCHEMA_VERSION = 20261214;
let initialized = false;
let initPromise: Promise<void> | null = null;

export async function initDb(): Promise<void> {
  if (initialized) return;
  if (initPromise) return initPromise;
  initPromise = (async () => {
    let version = 0;
    try {
      const result = await db.execute("SELECT version FROM cepabol_schema_meta WHERE id = 1");
      version = Number(result.rows[0]?.version ?? 0);
    } catch (error) {
      if (!(error instanceof Error) || !/no such table:.*cepabol_schema_meta/i.test(error.message)) throw error;
    }
    if (version >= SCHEMA_VERSION) {
      initialized = true;
      return;
    }
    await db.batch([
      "CREATE TABLE IF NOT EXISTS cepabol_schema_meta (id INTEGER PRIMARY KEY, version INTEGER NOT NULL)",
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, name TEXT, email TEXT UNIQUE, image TEXT,
        role TEXT DEFAULT 'student', status TEXT DEFAULT 'pendiente', phone TEXT DEFAULT '',
        age TEXT DEFAULT '', job_title TEXT DEFAULT '', education_level TEXT DEFAULT '',
        address TEXT DEFAULT '', certificate_photo TEXT DEFAULT '', registration_receipt TEXT,
        trial_exam_done INTEGER DEFAULT 0, username TEXT, password_hash TEXT,
        must_change_password INTEGER DEFAULT 0, created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, cuota INTEGER NOT NULL,
        monto INTEGER NOT NULL DEFAULT 100, status TEXT DEFAULT 'pendiente', payment_receipt TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS topics (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_order INTEGER NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT,
      video_url TEXT
    );`,
      `CREATE TABLE IF NOT EXISTS progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      topic_order INTEGER NOT NULL,
      score REAL DEFAULT 0,
      attempts INTEGER DEFAULT 0,
      passed INTEGER DEFAULT 0,
      completed_at TEXT,
      blocked INTEGER DEFAULT 0,
      UNIQUE(user_id, topic_order)
    );`,
      `CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      topic_order INTEGER NOT NULL,
      question TEXT NOT NULL,
      answer1 TEXT NOT NULL,
      answer2 TEXT NOT NULL,
      answer3 TEXT NOT NULL,
      answer4 TEXT NOT NULL,
      correct_answer INTEGER NOT NULL
    );`,
      `CREATE TABLE IF NOT EXISTS trial_feedback (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     TEXT NOT NULL UNIQUE,
      options     TEXT NOT NULL,
      created_at  DATETIME DEFAULT CURRENT_TIMESTAMP
    );`
    ], "write");
    const tables = ["users", "payments", "progress"] as const;
    const schemas = await db.batch(tables.map((table) => `PRAGMA table_info(${table})`), "read");
    const columns = new Map(tables.map((table, index) => [table, new Set(schemas[index].rows.map((row) => String(row.name)))]));
    const migrations: { table: typeof tables[number]; column: string; definition: string }[] = [
      { table: "users", column: "status", definition: "TEXT DEFAULT 'pendiente'" },
      { table: "users", column: "phone", definition: "TEXT DEFAULT ''" },
      { table: "users", column: "registration_receipt", definition: "TEXT" },
      { table: "users", column: "age", definition: "TEXT DEFAULT ''" },
      { table: "users", column: "job_title", definition: "TEXT DEFAULT ''" },
      { table: "users", column: "education_level", definition: "TEXT DEFAULT ''" },
      { table: "users", column: "address", definition: "TEXT DEFAULT ''" },
      { table: "users", column: "certificate_photo", definition: "TEXT DEFAULT ''" },
      { table: "users", column: "trial_exam_done", definition: "INTEGER DEFAULT 0" },
      { table: "users", column: "username", definition: "TEXT" },
      { table: "users", column: "password_hash", definition: "TEXT" },
      { table: "users", column: "must_change_password", definition: "INTEGER DEFAULT 0" },
      { table: "users", column: "created_at", definition: "DATETIME" },
      { table: "payments", column: "payment_receipt", definition: "TEXT" },
      { table: "progress", column: "blocked", definition: "INTEGER DEFAULT 0" },
    ];
    const pending = migrations.filter(({ table, column }) => !columns.get(table)!.has(column));
    if (pending.length) {
      try {
        await db.batch(pending.map(({ table, column, definition }) => `ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`), "write");
      } catch (error) {
        const latest = await db.batch(tables.map((table) => `PRAGMA table_info(${table})`), "read");
        if (pending.some(({ table, column }) => !latest[tables.indexOf(table)].rows.some((row) => row.name === column))) throw error;
      }
    }
    await db.batch([
      "CREATE INDEX IF NOT EXISTS idx_payments_user_cuota ON payments(user_id, cuota, status, monto)",
      "CREATE INDEX IF NOT EXISTS idx_payments_created ON payments(created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_users_role_created ON users(role, created_at DESC)",
      "CREATE INDEX IF NOT EXISTS idx_users_lower_email ON users(LOWER(email))",
      "CREATE INDEX IF NOT EXISTS idx_users_lower_username ON users(LOWER(username))",
      "CREATE INDEX IF NOT EXISTS idx_questions_topic ON questions(topic_order, id)",
      "CREATE INDEX IF NOT EXISTS idx_progress_blocked ON progress(blocked, topic_order)",
      { sql: "INSERT INTO cepabol_schema_meta (id, version) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET version = MAX(cepabol_schema_meta.version, excluded.version)", args: [SCHEMA_VERSION] },
    ], "write");
    initialized = true;
  })().catch((error) => { initPromise = null; throw error; });
  return initPromise;
}

// Un único inicializador compartido prepara el esquema y sus índices.
export const ensureCourseTables = initDb;

export async function insertEnrollmentPendingPayments(userId: string, months: 1 | 2 | 3): Promise<void> {
  void months;
  await db.execute({
    sql: "INSERT INTO payments (user_id, cuota, monto, status) SELECT ?, 1, ?, 'pendiente' WHERE NOT EXISTS (SELECT 1 FROM payments WHERE user_id = ? AND cuota = 1)",
    args: [userId, PRICE_TOTAL, userId],
  });
}

export async function getPaymentMaxTopic(userId: string): Promise<number> {
  const result = await db.execute({ sql: "SELECT cuota, monto, status FROM payments WHERE user_id = ? AND status = 'aprobado'", args: [userId] });
  return paymentMaxTopicFromRows(result.rows);
}

export async function hasCompletedTrial(userId: string, knownTrialExamDone?: boolean): Promise<boolean> {
  if (knownTrialExamDone) return true;
  await initDb();
  const result = await db.execute({
    sql: knownTrialExamDone === false
      ? "SELECT EXISTS(SELECT 1 FROM progress WHERE user_id = ? AND topic_order = 1 AND attempts > 0) AS done"
      : "SELECT COALESCE((SELECT trial_exam_done FROM users WHERE id = ?),0) = 1 OR EXISTS(SELECT 1 FROM progress WHERE user_id = ? AND topic_order = 1 AND attempts > 0) AS done",
    args: knownTrialExamDone === false ? [userId] : [userId, userId],
  });
  return Number(result.rows[0]?.done) === 1;
}

export async function markTrialExamDone(userId: string): Promise<void> {
  await db.execute({ sql: "UPDATE users SET trial_exam_done = 1 WHERE id = ?", args: [userId] });
}
