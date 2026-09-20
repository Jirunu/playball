import { PHOTO_MAX_BYTES, PHOTO_MIME_TYPES } from '@/features/nft-cards/model/types'

/**
 * 고른 사진이 올릴 수 있는 것인지 본다. 올릴 수 있으면 `null`, 아니면 보여줄 문구.
 *
 * 🔴 **서버 검증을 대신하지 않는다.** BE 는 헤더뿐 아니라 **실제 시그니처 바이트**까지 보고
 * (`nft-image-upload.ts`), 브라우저의 `File.type` 은 확장자에서 추측한 값이라 거짓일 수 있다.
 * 이것은 *5MB 사진을 올려놓고 왕복을 기다렸다가 거절당하는 것*을 줄이는 장치이고, 판정의
 * 정본은 서버다. 그래서 화면은 400 두 코드(`NFT_IMAGE_TOO_LARGE` ·
 * `NFT_IMAGE_UNSUPPORTED_TYPE`)를 **여전히 처리한다.**
 *
 * 순수함수다. `model/types.ts` 의 상수만 읽고 그 파일은 타입 하나 말고는 아무것도 부르지
 * 않는다 (코드 규칙 5).
 *
 * @param file 사용자가 고른 파일
 * @returns 막을 이유. 없으면 `null`
 */
export function checkPhotoFile(file: File): string | null {
  if (!(PHOTO_MIME_TYPES as readonly string[]).includes(file.type)) {
    return 'PNG 또는 JPEG 파일만 올릴 수 있어요.'
  }
  if (file.size > PHOTO_MAX_BYTES) {
    return `사진 크기는 ${formatFileSize(PHOTO_MAX_BYTES)} 까지예요. 고른 파일은 ${formatFileSize(file.size)} 예요.`
  }
  return null
}

const BYTES_PER_KB = 1024
const BYTES_PER_MB = 1024 * 1024

/**
 * 파일 크기 문구.
 *
 * **1MB 미만은 KB 로 쓴다.** MB 로만 쓰면 작은 사진이 `0MB` 가 되어 파일을 제대로 고른
 * 것인지 알 수 없다.
 *
 * 소수 한 자리까지 보여주고 딱 떨어지면 정수로 쓴다 — `5.0MB` 보다 `5MB` 가 읽힌다.
 */
export function formatFileSize(bytes: number): string {
  if (bytes < BYTES_PER_MB) {
    return `${Math.max(1, Math.round(bytes / BYTES_PER_KB)).toString()}KB`
  }
  const rounded = Math.round((bytes / BYTES_PER_MB) * 10) / 10
  return `${Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(1)}MB`
}
