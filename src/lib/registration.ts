// Deja margen para el formulario dentro del límite habitual de 4.5 MB del servidor.
export const MAX_REGISTRATION_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_REGISTRATION_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_REGISTRATION_PDF_BYTES = 2.5 * 1024 * 1024;
export const MAX_PREPARED_IMAGE_BYTES = 1.5 * 1024 * 1024;
export const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

export type RegistrationFields = {
  name: string;
  phone: string;
  age: string;
  jobTitle: string;
  educationLevel: string;
  address: string;
};

export function validateRegistration(fields: RegistrationFields): Partial<Record<keyof RegistrationFields, string>> {
  const errors: Partial<Record<keyof RegistrationFields, string>> = {};
  if (!fields.name.trim()) errors.name = "Por favor ingresa tu nombre completo.";
  if (!/^\d{7,15}$/.test(fields.phone.trim())) errors.phone = "Ingresa un celular válido (7-15 dígitos).";
  if (!fields.age.trim() || !Number.isInteger(Number(fields.age)) || Number(fields.age) < 1 || Number(fields.age) > 120) {
    errors.age = "Ingresa una edad entera entre 1 y 120 años.";
  }
  if (!fields.jobTitle.trim()) errors.jobTitle = "Ingresa tu cargo o autoridad.";
  if (!fields.educationLevel.trim()) errors.educationLevel = "Ingresa tu nivel de estudio.";
  if (!fields.address.trim()) errors.address = "Ingresa tu dirección.";
  for (const key of Object.keys(fields) as (keyof RegistrationFields)[]) {
    if (fields[key].length > 500) errors[key] = "Este campo no debe superar 500 caracteres.";
  }
  return errors;
}

export function validateRegistrationFiles(receipt: File | null, photo: File | null): string | null {
  if (!receipt || !receipt.size) return "Debes adjuntar el comprobante de pago.";
  if (!photo || !photo.size) return "Debes subir la foto para tu certificado.";
  if (!RECEIPT_TYPES.includes(receipt.type)) return "Comprobante no válido. Usa JPG, PNG, WebP o PDF.";
  if (!PHOTO_TYPES.includes(photo.type)) return "Foto no válida. Usa JPG, PNG o WebP.";
  if (receipt.size + photo.size > MAX_REGISTRATION_UPLOAD_BYTES) {
    return "La foto y el comprobante juntos no deben superar 4 MB. Reduce el tamaño de los archivos.";
  }
  return null;
}
