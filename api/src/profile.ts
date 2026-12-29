import { z } from 'zod'

export const PROFILE_PICTURE_MAX_BYTES = 1_000_000

export const profileUpdateInput = z.object({
  firstName: z.string().trim().min(1, 'Enter a first name').max(255),
  lastName: z.string().trim().max(255),
  nickname: z.string().trim().max(80, 'Nickname must be 80 characters or fewer').default(''),
  email: z.string().trim().min(3).max(255).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address'),
})

export type ProfileUpdateInput = z.infer<typeof profileUpdateInput>

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const jpegSignature = Buffer.from([0xff, 0xd8, 0xff])

export function detectProfilePictureMime(bytes: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length >= pngSignature.length && bytes.subarray(0, pngSignature.length).equals(pngSignature)) {
    return 'image/png'
  }
  if (bytes.length >= jpegSignature.length && bytes.subarray(0, jpegSignature.length).equals(jpegSignature)) {
    return 'image/jpeg'
  }
  if (
    bytes.length >= 12
    && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp'
  }
  return null
}

export function toPictureDataUrl(picture: Uint8Array | null | undefined, mime: string | null | undefined): string | null {
  if (!picture || !mime) return null
  return `data:${mime};base64,${Buffer.from(picture).toString('base64')}`
}
