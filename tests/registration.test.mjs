import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";

const resolveDependency = createRequire(import.meta.url);

// SQLite temporal real; Google y el almacenamiento externo se simulan.
const databasePath = path.join(os.tmpdir(), `cepabol-registration-${process.pid}-${Date.now()}.db`);
process.env.TURSO_DATABASE_URL = `file:${databasePath.replaceAll("\\", "/")}`;
process.env.TURSO_AUTH_TOKEN = "";
process.env.ADMIN_EMAIL = "admin@example.test";
const cache = new Map();
const removedFiles = [];
let uploads = 0;
let failPhotoUpload = false;
const storage = {
  saveRegistrationReceipt: async () => `https://test.invalid/receipt-${++uploads}`,
  savePaymentReceipt: async () => `https://test.invalid/payment-${++uploads}`,
  saveCertificatePhoto: async () => {
    if (failPhotoUpload) throw new Error("Simulated photo upload failure");
    return `https://test.invalid/photo-${++uploads}`;
  },
  deletePublicComprobanteIfExists: async (url) => { if (url) removedFiles.push(url); },
};
function load(filename) {
  filename = path.resolve(filename);
  if (cache.has(filename)) return cache.get(filename).exports;
  const mod = { exports: {} };
  cache.set(filename, mod);
  const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  function localRequire(id) {
    if (id === "@/lib/comprobantes") return storage;
    if (id === "@/lib/firebase-admin" || id === "./firebase-admin") return { adminAuth: { verifyIdToken: async (token) => {
      if (token === "invalid") throw new Error("Invalid token");
      const [uid, email] = token.split("|");
      return { uid, email, email_verified: token !== "unverified|person@example.test" };
    } } };
    if (id.startsWith("@/")) return load(path.join("src", id.slice(2)) + ".ts");
    if (id.startsWith(".")) return load(path.resolve(path.dirname(filename), id) + ".ts");
    return resolveDependency(id);
  }
  vm.runInThisContext(`(function(require,module,exports){${output}\n})`, { filename })(localRequire, mod, mod.exports);
  return mod.exports;
}
const { POST } = load("src/app/api/sync-user/route.ts");
const { db, initDb, ensureCourseTables } = load("src/lib/db.ts");
const fields = { name: "María Mamani", phone: "71539769", age: "30", jobTitle: "Dirigente", educationLevel: "Bachiller", address: "Oruro", enrollmentMonths: "3" };
async function submit(uid, changes = {}, options = {}) {
  const email = `${uid}@example.test`;
  const data = { ...fields, id: uid, email, ...changes };
  const form = new FormData();
  for (const [key, value] of Object.entries(data)) form.append(key, value);
  if (!options.noReceipt) form.append("receipt", new File(["receipt"], "receipt.pdf", { type: "application/pdf" }));
  if (!options.noPhoto) form.append("certificatePhoto", new File([new Uint8Array(options.photoSize || 10)], "photo", { type: options.photoType || "image/png" }));
  const headers = options.noToken ? {} : { Authorization: `Bearer ${options.token || `${uid}|${email}`}` };
  const response = await POST(new Request("http://localhost/api/sync-user", { method: "POST", headers, body: form }));
  return { status: response.status, body: await response.json() };
}
async function seedTrial(id, score = 100) {
  await db.execute({ sql: "INSERT INTO users (id,name,email,status,trial_exam_done) VALUES (?,'Visitante',?,'prueba',1)", args: [id, `${id}@prueba.local`] });
  await db.execute({ sql: "INSERT INTO progress (user_id,topic_order,score,attempts,passed,blocked) VALUES (?,1,?,1,1,0)", args: [id, score] });
}

test("Inscripción: validación, cuentas, pagos y migración atómica", async (t) => {
  // Simular una instalación anterior para comprobar las migraciones sin perder datos.
  await db.batch([
    "CREATE TABLE users (id TEXT PRIMARY KEY,name TEXT,email TEXT UNIQUE,image TEXT,role TEXT DEFAULT 'student')",
    "CREATE TABLE payments (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,cuota INTEGER,monto INTEGER,status TEXT,created_at TEXT)",
    "CREATE TABLE progress (id INTEGER PRIMARY KEY AUTOINCREMENT,user_id TEXT,topic_order INTEGER,score REAL DEFAULT 0,attempts INTEGER DEFAULT 0,passed INTEGER DEFAULT 0,completed_at TEXT,UNIQUE(user_id,topic_order))",
    "INSERT INTO users (id,name,email) VALUES ('legacy','Alumno anterior','legacy@example.test')",
  ], "write");
  await Promise.all([initDb(), initDb()]);
  await Promise.all([ensureCourseTables(), ensureCourseTables()]);
  t.mock.method(console, "error", () => {});
  t.after(() => {
    db.close();
    try { fs.rmSync(databasePath, { force: true }); } catch (error) {
      // El driver de Windows puede conservar el archivo abierto hasta salir del proceso.
      if (error.code !== "EBUSY") throw error;
    }
  });
  await t.test("actualiza un esquema anterior y conserva sus alumnos", async () => {
    const row = (await db.execute("SELECT name,phone,trial_exam_done,certificate_photo,registration_receipt FROM users WHERE id='legacy'")).rows[0];
    assert.equal(row.name, "Alumno anterior");
    assert.equal(Number(row.trial_exam_done), 0);
    assert((await db.execute("PRAGMA table_info(progress)")).rows.some(row => row.name === "blocked"));
    assert((await db.execute("PRAGMA table_info(payments)")).rows.some(row => row.name === "payment_receipt"));
  });
  await t.test("abre el Tema 1 gratis y reanuda la prueba sin desbloquear otros temas", async () => {
    const { NextRequest } = resolveDependency("next/server");
    const syncTrial = load("src/app/api/sync-trial/route.ts");
    const topicRoute = load("src/app/api/topics/[topicOrder]/route.ts");
    for (const number of [1, 2]) await db.execute({ sql: "INSERT INTO topics (topic_order,title) VALUES (?,?)", args: [number, `Tema ${number}`] });
    for (let index = 1; index <= 6; index++) await db.execute({ sql: "INSERT INTO questions (topic_order,question,answer1,answer2,answer3,answer4,correct_answer) VALUES (1,?,'A','B','C','D',1)", args: [`Pregunta ${index}`] });
    const request = (body) => new Request("http://localhost/api/sync-trial", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const trial = await (await syncTrial.POST(request({}))).json();
    const ctx = (number) => ({ params: Promise.resolve({ topicOrder: String(number) }) });
    const topic = await topicRoute.GET(new NextRequest(`http://localhost/api/topics/1?userId=${trial.id}&status=prueba`), ctx(1));
    assert.equal(topic.status, 200);
    assert.equal((await topic.json()).questions.length, 6);
    const blocked = await topicRoute.GET(new NextRequest(`http://localhost/api/topics/2?userId=${trial.id}&status=prueba`), ctx(2));
    assert.equal(blocked.status, 403);
    const answers = Array.from({ length: 6 }, (_, index) => ({ questionId: index + 1, selectedAnswer: 1 }));
    const result = await topicRoute.POST(new NextRequest("http://localhost/api/topics/1", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: trial.id, status: "prueba", answers }) }), ctx(1));
    assert.equal(result.status, 200);
    const resumed = await (await syncTrial.POST(request({ trialId: trial.id }))).json();
    assert.equal(resumed.id, trial.id); assert.equal(resumed.trialExamDone, true);
  });
  await t.test("guarda la opinión y permite reintentar sin duplicarla ni ocultar un fallo", async () => {
    const { NextRequest } = resolveDependency("next/server");
    const feedback = load("src/app/api/user-feedback/route.ts");
    const send = (options, userId = "legacy") => feedback.POST(new NextRequest("http://localhost/api/user-feedback", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId, options }) }));
    assert.equal((await send([])).status, 400);
    assert.equal((await send(["Falta de tiempo"], 123)).status, 400);
    assert.equal((await send(["Falta de tiempo", "Falta de tiempo"])).status, 200);
    let rows = (await db.execute("SELECT options FROM trial_feedback WHERE user_id='legacy'")).rows;
    assert.equal(rows.length, 1); assert.deepEqual(JSON.parse(rows[0].options), ["Falta de tiempo"]);
    await db.execute("CREATE TRIGGER reject_feedback BEFORE UPDATE ON trial_feedback WHEN NEW.user_id='legacy' BEGIN SELECT RAISE(ABORT,'Simulated feedback failure'); END");
    assert.equal((await send(["Lo pensaré más adelante"])).status, 500);
    rows = (await db.execute("SELECT options FROM trial_feedback WHERE user_id='legacy'")).rows;
    assert.deepEqual(JSON.parse(rows[0].options), ["Falta de tiempo"]);
    await db.execute("DROP TRIGGER reject_feedback");
    assert.equal((await send(["Lo pensaré más adelante"])).status, 200);
    rows = (await db.execute("SELECT options FROM trial_feedback WHERE user_id='legacy'")).rows;
    assert.equal(rows.length, 1); assert.deepEqual(JSON.parse(rows[0].options), ["Lo pensaré más adelante"]);
  });
  await t.test("rechaza solicitudes sin sesión, sesión inválida y suplantación", async () => {
    assert.equal((await submit("no-auth", {}, { noToken: true })).status, 401);
    assert.equal((await submit("bad-auth", {}, { token: "invalid" })).status, 401);
    assert.equal((await submit("unverified", {}, { token: "unverified|person@example.test" })).status, 403);
    assert.equal((await submit("person", { email: "admin@example.test" })).status, 403);
    assert.equal(uploads, 0);
  });
  await t.test("valida datos obligatorios y edades antes de subir archivos", async () => {
    for (const changes of [{ name: " " }, { phone: "abc" }, { age: "-1" }, { age: "1.5" }, { age: "121" }, { jobTitle: "" }, { educationLevel: "" }, { address: "" }]) {
      assert.equal((await submit("invalid-fields", changes)).status, 400);
    }
    assert.equal(uploads, 0);
  });
  await t.test("rechaza archivos ausentes, PDF como foto y archivos grandes", async () => {
    for (const options of [{ noReceipt: true }, { noPhoto: true }, { photoType: "application/pdf" }, { photoSize: 4 * 1024 * 1024 }]) {
      assert.equal((await submit("invalid-files", {}, options)).status, 400);
    }
    assert.equal(uploads, 0);
  });
  await t.test("admite PDF y fotos pequeños; rechaza originales que superan los límites", async () => {
    const { prepareRegistrationFile } = load("src/lib/prepare-registration-file.ts");
    const photo = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    assert.equal(await prepareRegistrationFile(photo, "photo"), photo);
    const pdf = new File([new Uint8Array(2 * 1024 * 1024)], "receipt.pdf", { type: "application/pdf" });
    assert.equal(await prepareRegistrationFile(pdf, "receipt"), pdf);
    await assert.rejects(prepareRegistrationFile(new File([new Uint8Array(21 * 1024 * 1024)], "photo.jpg", { type: "image/jpeg" }), "photo"), /20 MB/);
    await assert.rejects(prepareRegistrationFile(new File([new Uint8Array(3 * 1024 * 1024)], "receipt.pdf", { type: "application/pdf" }), "receipt"), /2.5 MB/);
  });
  await t.test("crea inscripción directa pendiente con un pago de 350 Bs y ambos archivos", async () => {
    const result = await submit("direct"); assert.equal(result.status, 200, JSON.stringify(result.body));
    assert.equal(result.body.status, "pendiente");
    const user = (await db.execute("SELECT * FROM users WHERE id='direct'")).rows[0];
    assert.equal(user.name, fields.name); assert(user.registration_receipt); assert(user.certificate_photo);
    const payments = (await db.execute("SELECT * FROM payments WHERE user_id='direct'")).rows;
    assert.equal(payments.length, 1); assert.equal(Number(payments[0].monto), 350); assert.equal(payments[0].payment_receipt, user.registration_receipt);
  });
  await t.test("reintentar no duplica pagos y un comprobante nuevo reemplaza al anterior", async () => {
    const before = (await db.execute("SELECT * FROM users WHERE id='direct'")).rows[0];
    assert.equal((await submit("direct", { name: "María Actualizada" })).status, 200);
    const users = (await db.execute("SELECT * FROM users WHERE id='direct'")).rows;
    assert.equal(users[0].name, "María Actualizada"); assert(removedFiles.includes(before.registration_receipt));
    assert.equal((await db.execute("SELECT id FROM payments WHERE user_id='direct'")).rows.length, 1);
  });
  await t.test("reanuda un pago rechazado sin duplicarlo ni mantener el precio anterior", async () => {
    await db.execute("UPDATE payments SET status='rechazado',monto=300 WHERE user_id='direct'");
    assert.equal((await submit("direct")).status, 200);
    const payments = (await db.execute("SELECT * FROM payments WHERE user_id='direct'")).rows;
    assert.equal(payments.length, 1); assert.equal(payments[0].status, "pendiente"); assert.equal(Number(payments[0].monto), 350);
  });
  await t.test("migra prueba y combina temas coincidentes conservando aprobación", async () => {
    await seedTrial("prueba_merge");
    await db.execute("INSERT INTO progress (user_id,topic_order,score,attempts,passed,blocked) VALUES ('direct',1,33,2,0,1)");
    await db.execute("INSERT INTO trial_feedback (user_id,options) VALUES ('prueba_merge','[\"Tiempo\"]')");
    const result = await submit("direct", { trialId: "prueba_merge" }); assert.equal(result.status, 200, JSON.stringify(result.body));
    const progress = (await db.execute("SELECT * FROM progress WHERE user_id='direct' AND topic_order=1")).rows[0];
    assert.equal(Number(progress.score), 100); assert.equal(Number(progress.passed), 1); assert.equal(Number(progress.blocked), 0);
    assert.equal((await db.execute("SELECT id FROM users WHERE id='prueba_merge'")).rows.length, 0);
    assert.equal(Number((await db.execute("SELECT trial_exam_done FROM users WHERE id='direct'")).rows[0].trial_exam_done), 1);
    assert.equal((await db.execute("SELECT id FROM trial_feedback WHERE user_id='direct'")).rows.length, 1);
  });
  await t.test("un fallo de base de datos revierte el registro y conserva la prueba", async () => {
    await seedTrial("prueba_rollback");
    await db.execute("CREATE TRIGGER reject_payment BEFORE INSERT ON payments WHEN NEW.user_id='rollback' BEGIN SELECT RAISE(ABORT,'Simulated payment failure'); END");
    const removedBefore = removedFiles.length;
    const result = await submit("rollback", { trialId: "prueba_rollback" }); assert.equal(result.status, 500);
    assert.equal((await db.execute("SELECT id FROM users WHERE id='rollback'")).rows.length, 0);
    assert.equal((await db.execute("SELECT id FROM users WHERE id='prueba_rollback'")).rows.length, 1);
    assert.equal((await db.execute("SELECT id FROM progress WHERE user_id='prueba_rollback'")).rows.length, 1);
    assert.equal(removedFiles.length, removedBefore + 2);
  });
  await t.test("limpia el comprobante si falla la subida de la foto", async () => {
    const removedBefore = removedFiles.length;
    failPhotoUpload = true;
    try { assert.equal((await submit("storage-failure")).status, 500); } finally { failPhotoUpload = false; }
    assert.equal(removedFiles.length, removedBefore + 1);
    assert.equal((await db.execute("SELECT id FROM users WHERE id='storage-failure'")).rows.length, 0);
  });
  await t.test("una cuenta activa no vuelve a pendiente ni genera otro pago", async () => {
    await db.execute("UPDATE users SET status='activo' WHERE id='direct'");
    const before = uploads;
    const result = await submit("direct"); assert.equal(result.status, 200); assert.equal(result.body.status, "activo");
    assert.equal(uploads, before); assert.equal((await db.execute("SELECT id FROM payments WHERE user_id='direct'")).rows.length, 1);
  });
  await t.test("mis cursos devuelve temas y pagos juntos, y usa los pagos recién aprobados", async () => {
    const { NextRequest } = resolveDependency("next/server");
    const courses = load("src/app/api/course-topics/route.ts");
    const payments = load("src/app/api/payments/route.ts");
    await db.execute("INSERT INTO users (id,name,email,status) VALUES ('access','Alumno','access@example.test','activo')");
    await db.execute("INSERT INTO payments (user_id,cuota,monto,status) VALUES ('access',1,100,'pendiente')");
    const request = () => new NextRequest("http://localhost/api/course-topics?userId=access&status=activo");
    let body = await (await courses.GET(request())).json();
    assert.equal(body.payments.length, 1); assert.equal(body.paymentMaxTopic, 0); assert.equal(body.topics[0].unlocked, false);
    await db.execute("UPDATE payments SET status='aprobado' WHERE user_id='access'");
    body = await (await courses.GET(request())).json();
    assert(body.paymentMaxTopic > 0); assert.equal(body.topics[0].unlocked, true);
    const paymentBody = await (await payments.GET(new NextRequest("http://localhost/api/payments?userId=access"))).json();
    assert.equal(body.paymentMaxTopic, paymentBody.maxTopic);
    await db.execute("UPDATE payments SET status='rechazado' WHERE user_id='access'");
    body = await (await courses.GET(request())).json(); assert.equal(body.paymentMaxTopic, 0);
  });
  await t.test("el acceso mantiene pagos de 300/350 Bs y las cuotas anteriores", async () => {
    const { paymentMaxTopicFromRows } = load("src/lib/course-access.ts");
    const { MAX_TOPIC } = load("src/lib/modulos.ts");
    assert(paymentMaxTopicFromRows([{ cuota: 1, monto: 350, status: "aprobado" }]) >= MAX_TOPIC);
    assert(paymentMaxTopicFromRows([{ cuota: 1, monto: 300, status: "aprobado" }]) >= MAX_TOPIC);
    assert.equal(paymentMaxTopicFromRows([{ cuota: 1, monto: 350, status: "pendiente" }]), 0);
    const partial = paymentMaxTopicFromRows([{ cuota: 1, monto: 100, status: "aprobado" }]);
    assert(partial > 0 && partial < MAX_TOPIC);
  });
  await t.test("un alumno activo respeta el pago, la secuencia y el bloqueo al rendir", async () => {
    const { NextRequest } = resolveDependency("next/server");
    const topic = load("src/app/api/topics/[topicOrder]/route.ts");
    const context = (number) => ({ params: Promise.resolve({ topicOrder: String(number) }) });
    const get = (number) => topic.GET(new NextRequest(`http://localhost/api/topics/${number}?userId=access&status=activo`), context(number));
    assert.equal((await get(1)).status, 403);
    await db.execute("UPDATE payments SET status='aprobado',monto=350 WHERE user_id='access'");
    assert.equal((await get(1)).status, 200); assert.equal((await get(2)).status, 403);
    const questions = (await db.execute("SELECT id FROM questions WHERE topic_order=1 ORDER BY id LIMIT 6")).rows;
    const submitExam = (choice) => topic.POST(new NextRequest("http://localhost/api/topics/1", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: "access", status: "activo", answers: questions.map(row => ({ questionId: Number(row.id), selectedAnswer: choice })) }) }), context(1));
    assert.equal((await submitExam(1.5)).status, 400);
    for (let index = 0; index < 3; index++) assert.equal((await submitExam(2)).status, 200);
    assert.equal((await submitExam(1)).status, 403);
    await db.execute("UPDATE progress SET blocked=0,attempts=0 WHERE user_id='access'");
    assert.equal((await submitExam(1)).status, 200); assert.equal((await get(2)).status, 200);
  });
  await t.test("consultar un pago aprobado no sube otro archivo ni cambia su estado", async () => {
    const { NextRequest } = resolveDependency("next/server");
    const route = load("src/app/api/payments/route.ts");
    const form = new FormData(); form.append("userId", "access"); form.append("cuota", "1");
    form.append("receipt", new File(["receipt"], "receipt.png", { type: "image/png" }));
    const before = uploads;
    assert.equal((await route.POST(new NextRequest("http://localhost/api/payments", { method: "POST", body: form }))).status, 409);
    assert.equal(uploads, before);
  });
  await t.test("el esquema actualizado se comprueba una vez y sus búsquedas usan índices", async () => {
    for (const [sql, index] of [
      ["EXPLAIN QUERY PLAN SELECT monto FROM payments WHERE user_id='access' AND cuota=1", "idx_payments_user_cuota"],
      ["EXPLAIN QUERY PLAN SELECT id FROM users WHERE LOWER(username)=LOWER('test')", "idx_users_lower_username"],
      ["EXPLAIN QUERY PLAN SELECT id FROM questions WHERE topic_order=1 ORDER BY id", "idx_questions_topic"],
    ]) {
      assert((await db.execute(sql)).rows.some(row => String(row.detail).includes(index)));
    }
    const file = path.resolve("src/lib/db.ts"); const original = cache.get(file); cache.delete(file);
    const fresh = load(file); cache.set(file, original);
    const execute = fresh.db.execute.bind(fresh.db); let reads = 0;
    fresh.db.execute = (...args) => { reads++; return execute(...args); };
    try {
      await Promise.all([fresh.initDb(), fresh.ensureCourseTables()]);
      assert.equal(reads, 1);
      await fresh.initDb(); assert.equal(reads, 1);
    } finally { fresh.db.close(); }
  });
  await t.test("administración verifica permisos frescos y agrupa su resumen", async () => {
    const { NextRequest } = resolveDependency("next/server");
    await db.execute("INSERT INTO users (id,name,email,role,status) VALUES ('review-admin','Admin','review-admin@example.test','admin','activo')");
    const overview = load("src/app/api/admin/overview/route.ts");
    const request = (uid) => new NextRequest("http://localhost/api/admin/overview", { headers: uid ? { Authorization: `Bearer ${uid}|${uid}@example.test` } : {} });
    assert.equal((await overview.GET(request())).status, 401);
    assert.equal((await overview.GET(request("access"))).status, 403);
    const result = await overview.GET(request("review-admin")); assert.equal(result.status, 200);
    const data = await result.json(); assert(data.users.length); assert(data.payments.length);
    assert(!("password_hash" in data.users[0]));
    await db.execute("UPDATE users SET role='student' WHERE id='review-admin'");
    assert.equal((await overview.GET(request("review-admin"))).status, 403);
    await db.execute("UPDATE users SET role='admin' WHERE id='review-admin'");
  });
  await t.test("crear, activar, editar y eliminar alumnos mantiene todos los registros relacionados", async () => {
    const { NextRequest } = resolveDependency("next/server");
    const users = load("src/app/api/admin/users/route.ts");
    const edit = load("src/app/api/admin/users/[id]/route.ts");
    const login = load("src/app/api/auth/login/route.ts");
    const headers = { Authorization: "Bearer review-admin|review-admin@example.test", "Content-Type": "application/json" };
    const request = (method, body) => new NextRequest("http://localhost/api/admin/users", { method, headers, body: body ? JSON.stringify(body) : undefined });
    const response = await users.POST(request("POST", { name: "Alumno de prueba", username: "speedtest", password: "TestPass123" }));
    assert.equal(response.status, 201, await response.clone().text()); const created = await response.json();
    assert(Number(created.paymentMax) > 0);
    const credentials = await login.POST(new NextRequest("http://localhost/api/auth/login", { method: "POST", headers, body: JSON.stringify({ username: "SPEEDTEST", password: "TestPass123" }) }));
    assert.equal(credentials.status, 200); assert.equal((await credentials.json()).mustChangePassword, true);
    const context = { params: Promise.resolve({ id: created.id }) };
    assert.equal((await edit.PATCH(request("PATCH", { name: "Editado", password: "x" }), context)).status, 400);
    assert.equal((await db.execute({ sql: "SELECT name FROM users WHERE id=?", args: [created.id] })).rows[0].name, "Alumno de prueba");
    assert.equal((await edit.PATCH(request("PATCH", { status: "activo" }), context)).status, 200);
    assert.equal((await db.execute({ sql: "SELECT id FROM progress WHERE user_id=?", args: [created.id] })).rows.length, 1);
    assert.equal((await edit.DELETE(request("DELETE"), context)).status, 200);
    for (const table of ["users", "payments", "progress", "trial_feedback"]) {
      const column = table === "users" ? "id" : "user_id";
      assert.equal((await db.execute({ sql: `SELECT 1 FROM ${table} WHERE ${column}=?`, args: [created.id] })).rows.length, 0);
    }
  });
  await t.test("las lecturas simultáneas se comparten sin guardar permisos ni compartir cuentas", async (sub) => {
    const { deduplicatedFetch } = load("src/lib/api-client.ts");
    let calls = 0; let release;
    sub.mock.method(globalThis, "fetch", async () => { calls++; await new Promise(resolve => { release = resolve; }); return new Response(JSON.stringify({ success: true })); });
    const first = deduplicatedFetch("/api/user-role?email=test");
    const second = deduplicatedFetch("/api/user-role?email=test");
    assert.equal(calls, 1); release();
    const responses = await Promise.all([first, second]);
    assert.deepEqual(await responses[0].json(), await responses[1].json());
    const next = deduplicatedFetch("/api/user-role?email=test"); assert.equal(calls, 2); release(); await next;
    sub.mock.method(globalThis, "fetch", async () => { calls++; return new Response("{}"); });
    await Promise.all([
      deduplicatedFetch("/api/admin/users", { headers: { Authorization: "Bearer first" } }),
      deduplicatedFetch("/api/admin/users", { headers: { Authorization: "Bearer second" } }),
    ]);
    assert.equal(calls, 4);
    await Promise.all([deduplicatedFetch("/api/user-feedback", { method: "POST" }), deduplicatedFetch("/api/user-feedback", { method: "POST" })]);
    assert.equal(calls, 6);
  });

  await t.test("el presupuesto de viajes a BD evita volver a introducir consultas duplicadas", async () => {
    const { NextRequest } = resolveDependency("next/server");
    await db.execute("INSERT INTO users (id,name,email,status,trial_exam_done) VALUES ('query-trial','Visitante','query-trial@prueba.local','prueba',1)");
    const trials = load("src/app/api/sync-trial/route.ts");
    const topics = load("src/app/api/topics/[topicOrder]/route.ts");
    const courses = load("src/app/api/course-topics/route.ts");
    const payments = load("src/app/api/payments/route.ts");
    const role = load("src/app/api/user-role/route.ts");
    const feedback = load("src/app/api/user-feedback/route.ts");
    const overview = load("src/app/api/admin/overview/route.ts");
    const jsonRequest = (url, body) => new NextRequest(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const context = { params: Promise.resolve({ topicOrder: "1" }) };
    const originalExecute = db.execute.bind(db), originalBatch = db.batch.bind(db);
    let trips = 0;
    db.execute = (...args) => { trips++; return originalExecute(...args); };
    db.batch = (...args) => { trips++; return originalBatch(...args); };
    const metrics = [];
    try {
      const cases = [
        ["Mis cursos: alumno activo", 1, () => courses.GET(new NextRequest("http://localhost/api/course-topics?userId=access&status=activo"))],
        ["Mis cursos: prueba", 1, () => courses.GET(new NextRequest("http://localhost/api/course-topics?userId=query-trial&status=prueba"))],
        ["Pagos del alumno", 1, () => payments.GET(new NextRequest("http://localhost/api/payments?userId=access"))],
        ["Abrir tema: alumno activo", 1, () => topics.GET(new NextRequest("http://localhost/api/topics/1?userId=access&status=activo"), context)],
        ["Cuenta y prueba en el registro", 1, () => role.GET(new Request("http://localhost/api/user-role?email=access@example.test&trialId=query-trial"))],
        ["Reanudar prueba", 1, () => trials.POST(jsonRequest("http://localhost/api/sync-trial", { trialId: "query-trial" }))],
        ["Guardar opinión", 1, () => feedback.POST(jsonRequest("http://localhost/api/user-feedback", { userId: "query-trial", options: ["Falta de tiempo"] }))],
        ["Enviar examen de prueba", 2, () => topics.POST(jsonRequest("http://localhost/api/topics/1", { userId: "query-trial", status: "prueba", answers: Array.from({ length: 6 }, (_, index) => ({ questionId: index + 1, selectedAnswer: 1 })) }), context)],
        ["Resumen administrativo con autorización", 2, () => overview.GET(new NextRequest("http://localhost/api/admin/overview", { headers: { Authorization: "Bearer review-admin|review-admin@example.test" } }))],
      ];
      for (const [name, budget, run] of cases) {
        trips = 0;
        const response = await run();
        assert.equal(response.status, 200, `${name}: ${await response.clone().text()}`);
        assert(trips <= budget, `${name}: ${trips} viajes superan el presupuesto de ${budget}`);
        metrics.push({ flujo: name, viajesBD: trips });
      }
    } finally { db.execute = originalExecute; db.batch = originalBatch; }
    fs.mkdirSync(".next", { recursive: true });
    fs.writeFileSync(".next/performance-query-counts.json", JSON.stringify(metrics, null, 2));
    console.log("Viajes a BD verificados:", JSON.stringify(metrics));
  });

});
