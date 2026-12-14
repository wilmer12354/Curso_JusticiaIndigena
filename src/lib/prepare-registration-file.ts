"use client";

import {
  MAX_REGISTRATION_IMAGE_BYTES, MAX_REGISTRATION_PDF_BYTES,
  MAX_PREPARED_IMAGE_BYTES, PHOTO_TYPES, RECEIPT_TYPES,
} from "./registration";

/** Prepara las fotos en el dispositivo; el servidor recibe archivos pequeños. */
export async function prepareRegistrationFile(file: File, kind: "photo" | "receipt"): Promise<File> {
  const allowedTypes = kind === "photo" ? PHOTO_TYPES : RECEIPT_TYPES;
  if (!file.size) throw new Error("El archivo está vacío. Elige otro archivo.");
  if (!allowedTypes.includes(file.type)) {
    throw new Error(kind === "photo" ? "Usa una foto JPG, PNG o WebP." : "Usa JPG, PNG, WebP o PDF.");
  }
  if (file.type === "application/pdf") {
    if (file.size > MAX_REGISTRATION_PDF_BYTES) {
      throw new Error("El PDF supera 2.5 MB. Puedes adjuntar una foto del comprobante de hasta 20 MB.");
    }
    return file;
  }
  if (file.size > MAX_REGISTRATION_IMAGE_BYTES) {
    throw new Error("La imagen supera 20 MB. Elige una foto de menor tamaño.");
  }
  if (file.size <= MAX_PREPARED_IMAGE_BYTES) return file;

  const imageUrl = URL.createObjectURL(file);
  const image = new Image();
  try {
    image.src = imageUrl;
    await image.decode();
    const limit = kind === "receipt" ? 2560 : 2048;
    const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
    let width = Math.max(1, Math.round(image.naturalWidth * scale));
    let height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("No se pudo preparar la imagen en este navegador.");
    for (let attempt = 0; attempt < 4; attempt++) {
      canvas.width = width;
      canvas.height = height;
      // JPEG no admite transparencia: conservar un fondo blanco legible.
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.drawImage(image, 0, 0, width, height);
      for (const quality of [0.92, 0.84, 0.76]) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
        if (blob && blob.size <= MAX_PREPARED_IMAGE_BYTES) {
          const name = file.name.replace(/\.[^.]+$/, "") || "imagen";
          return new File([blob], `${name}.jpg`, { type: "image/jpeg", lastModified: file.lastModified });
        }
      }
      width = Math.max(1, Math.round(width * 0.8));
      height = Math.max(1, Math.round(height * 0.8));
    }
    throw new Error("No se pudo reducir la imagen. Prueba con otra foto.");
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("No se pudo")) throw error;
    throw new Error("No se pudo leer esta foto. Prueba con otra imagen JPG, PNG o WebP.");
  } finally {
    image.src = "";
    URL.revokeObjectURL(imageUrl);
  }
}
