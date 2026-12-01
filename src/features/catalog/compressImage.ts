/** Longest side kept for product photos; enough for full-width product pages. */
export const PRODUCT_IMAGE_MAX_SIDE = 2000
/** Photos at or under this size and dimension are uploaded as they are. */
const SKIP_BELOW_BYTES = 900 * 1024
const WEBP_QUALITY = 0.86

export function fitWithin(width: number, height: number, maxSide = PRODUCT_IMAGE_MAX_SIDE) {
  const longest = Math.max(width, height)
  if (longest <= maxSide) return { width, height }
  const scale = maxSide / longest
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}

/**
 * Shrinks a phone photo before upload: resized to fit 2000px and re-encoded
 * as WebP. Large camera photos (often over the 5 MB limit) become a few
 * hundred KB, so they upload fast and load fast on the site. Falls back to
 * the original file if the browser cannot decode or the result is larger.
 */
export async function compressProductImage(file: File): Promise<File> {
  if (typeof createImageBitmap !== "function" || typeof document === "undefined") return file
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file)
  } catch {
    return file
  }
  try {
    const target = fitWithin(bitmap.width, bitmap.height)
    const alreadySmall =
      file.size <= SKIP_BELOW_BYTES &&
      target.width === bitmap.width &&
      target.height === bitmap.height
    if (alreadySmall) return file

    const canvas = document.createElement("canvas")
    canvas.width = target.width
    canvas.height = target.height
    const context = canvas.getContext("2d")
    if (!context) return file
    context.imageSmoothingQuality = "high"
    context.drawImage(bitmap, 0, 0, target.width, target.height)
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", WEBP_QUALITY),
    )
    if (!blob || blob.type !== "image/webp" || blob.size >= file.size) return file
    const name = file.name.replace(/\.[^.]+$/, "") || "anh-san-pham"
    return new File([blob], `${name}.webp`, { type: "image/webp", lastModified: Date.now() })
  } finally {
    bitmap.close()
  }
}
