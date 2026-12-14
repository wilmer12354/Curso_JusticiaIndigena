import { CUOTA_MAX_TOPIC } from "./modulos";
import { PRICE_TOTAL } from "./pricing";

type PaymentRow = Record<string, unknown>;
type ProgressRow = Record<string, unknown>;

/** Calcular el acceso con los pagos ya leídos, sin volver a consultar la base. */
export function paymentMaxTopicFromRows(rows: readonly PaymentRow[]): number {
  const approved = rows.filter((row) => row.status === undefined || row.status === "aprobado");
  if (approved.some((row) => Number(row.monto) === PRICE_TOTAL || Number(row.monto) === 300)) return CUOTA_MAX_TOPIC[3];
  const cuotas = new Set(approved.map((row) => Number(row.cuota)));
  if (cuotas.has(3) || cuotas.size >= 3) return CUOTA_MAX_TOPIC[3];
  if (cuotas.has(2)) return CUOTA_MAX_TOPIC[2];
  if (cuotas.has(1)) return CUOTA_MAX_TOPIC[1];
  return 0;
}

export function unlockedTopicFromRows(status: string | null, paymentMaxTopic: number, rows: readonly ProgressRow[]): number {
  if (status === "prueba") return 1;
  if (status !== "activo" || paymentMaxTopic < 1) return 0;
  let unlocked = 1;
  for (const row of rows) {
    if (Number(row.passed) === 1) {
      const topic = Number(row.topic_order);
      unlocked = Math.max(unlocked, topic + 1 <= paymentMaxTopic ? topic + 1 : topic);
    }
  }
  return unlocked;
}
