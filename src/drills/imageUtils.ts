import type { ReferenceImage } from './types'

const MAX_DIMENSION_PX = 1200
const JPEG_QUALITY = 0.78
const MAX_UPLOAD_BYTES = 18 * 1024 * 1024 // guard against absurdly huge files before decode

/**
 * Compress an uploaded image file on the client using HTML Canvas and re-encode as JPEG.
 * Drawing to a fresh canvas and calling toDataURL/toBlob strips ALL EXIF, GPS location,
 * camera model, and other metadata before saving.
 */
export async function compressAndStripReferenceImage(
  file: File,
  caption = '',
): Promise<ReferenceImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (JPEG, PNG, or WebP).')
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Image file is larger than 18 MB. Please choose a smaller photo.')
  }

  const bitmap = await loadImageElement(file)
  const srcW = bitmap.naturalWidth || bitmap.width
  const srcH = bitmap.naturalHeight || bitmap.height
  if (srcW <= 0 || srcH <= 0) {
    throw new Error('Could not read image dimensions.')
  }

  const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(srcW, srcH))
  const width = Math.max(1, Math.round(srcW * scale))
  const height = Math.max(1, Math.round(srcH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('Canvas 2D context is not available.')
  }
  // Fill dark neutral background in case PNG has transparency
  ctx.fillStyle = '#111827'
  ctx.fillRect(0, 0, width, height)
  ctx.drawImage(bitmap, 0, 0, width, height)

  // Re-encoding via canvas strips EXIF, GPS location, and all file metadata
  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY)
  const sizeBytes = Math.round(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4)

  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

  return {
    id,
    dataUrl,
    caption: caption.trim() || undefined,
    width,
    height,
    sizeBytes,
    addedAt: new Date().toISOString(),
  }
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not decode this image file.'))
    }
    img.src = url
  })
}
