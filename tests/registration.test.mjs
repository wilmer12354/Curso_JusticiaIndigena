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
    if (id === "@/lib/firebase-admin") return { adminAuth: { verifyIdToken: async (token) => {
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
  await initDb(); await ensureCourseTables();
  t.mock.method(console, "error", () => {});
  t.after(() => {
    db.close();
    try { fs.rmSync(databasePath, { force: true }); } catch (error) {
      // El driver de Windows puede conservar el archivo abierto hasta salir del proceso.
      if (error.code !== "EBUSY") throw error;
    }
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
});
