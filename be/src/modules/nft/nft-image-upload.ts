/**
 * @file NFT 원본 사진 업로드 제약
 * @description 크기·형식 제한과 그 위반을 표준 에러 봉투로 옮기는 인터셉터를 한곳에 모은다.
 */

import {
  HttpStatus,
  Injectable,
  PayloadTooLargeException,
  type CallHandler,
  type ExecutionContext,
  type NestInterceptor,
  type Type,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Observable } from 'rxjs';
import { AppException } from '../../common/errors/app.exception';
import { ERROR_CODES } from '../../common/errors/codes';

/** 멀티파트 필드 이름. Swagger 스키마·e2e·`@UploadedFile()` 이 같은 값을 봐야 한다. */
export const NFT_IMAGE_FIELD = 'image';

/**
 * 원본 사진 최대 크기 (5 MiB).
 *
 * 휴대폰 사진 상단이 3~5MB 다. 이 값이 상한을 정하는 곳은 **두 군데**인데 —
 * 여기서 받는 바이트와, -759 가 그것을 base64 로 바꿔 GPU 에 보낼 때의 약 6.7MB JSON —
 * 뒤쪽 제약을 우리가 모른다(`docs/ai_api_contract.md` §7-2 에 크기 제한이 없다).
 * GPU 쪽 실측이 오면 **이 상수 하나만** 고치면 된다.
 */
export const NFT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * 허용 형식. AI 계약 §7-2 의 예시가 `data:image/jpeg` 이고 생성 결과는 PNG 로 고정돼 있다.
 * WebP 는 넣지 않는다 — GPU 가 받아 주는지 확인되지 않았다.
 */
export const NFT_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg'] as const;

/**
 * 핸들러가 받는 파일. **`Express.Multer.File` 을 쓰지 않는다.**
 *
 * 그 타입은 `@types/multer` 가 선언하는 전역인데, 그것을 깔면 멀티파트 업로드 한 곳 때문에
 * 의존성이 하나 는다. Nest 의 multer 인터페이스는 그 전역을 참조하지 않으므로 **실제로 쓰는
 * 세 칸만** 여기서 선언한다.
 */
export interface UploadedImage {
  /** 클라이언트가 말한 형식. **사실이라는 보증이 없다** — {@link assertImageBytes} 가 확인한다 */
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** PNG 시그니처 `\x89PNG`. */
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47];
/** JPEG 시그니처 `FF D8 FF`. 뒤 한 바이트는 변형(JFIF·EXIF)마다 달라 보지 않는다. */
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

/** 형식 위반. 헤더로 걸러도, 내용으로 걸러도 같은 코드다 — 화면이 할 일이 같다. */
function unsupportedType(): AppException {
  return new AppException(
    ERROR_CODES.NFT_IMAGE_UNSUPPORTED_TYPE,
    HttpStatus.BAD_REQUEST,
    'PNG 또는 JPEG 사진만 올릴 수 있습니다.',
    { field: NFT_IMAGE_FIELD, allowed: [...NFT_IMAGE_MIME_TYPES] },
  );
}

/**
 * 파일 앞부분이 정말 PNG·JPEG 인지 본다.
 *
 * 🔴 **`Content-Type` 만 믿으면 "형식 제한" 이 아니다.** 그 값은 클라이언트가 지어낸
 * 문자열이라 `image/png` 라고 적힌 실행 파일이 그대로 통과한다. 헤더 검사(멀티파트
 * `fileFilter`)는 **스트림을 읽기 전에 끊는** 값이 있어 남기고, 판정은 여기서 한다.
 *
 * @param buffer 업로드된 바이트
 * @throws {AppException} NFT_IMAGE_UNSUPPORTED_TYPE 시그니처가 PNG·JPEG 가 아닐 때
 */
export function assertImageBytes(buffer: Buffer): void {
  if (!startsWith(buffer, PNG_MAGIC) && !startsWith(buffer, JPEG_MAGIC)) {
    throw unsupportedType();
  }
}

/** 시그니처 바이트로 시작하는지. */
function startsWith(buffer: Uint8Array, magic: number[]): boolean {
  return magic.every((byte, index) => buffer[index] === byte);
}

/**
 * 업로드된 사진을 GPU 에 보낼 `data:` URI 로 만든다 (S15P21A503-759).
 *
 * 계약(`docs/ai_api_contract.md` §7-2)이 이미지를 **`data:` URI 문자열**로 주고받기로 했다.
 * 형식은 시그니처로 되읽는다 — 클라이언트가 말한 `Content-Type` 은 믿지 않고
 * ({@link assertImageBytes} 와 같은 이유), 바이트 안에 이미 있는 사실이라 따로 저장하지도
 * 않는다.
 *
 * **판정 규칙이 {@link assertImageBytes} 와 같은 파일에 있어야** 둘이 어긋나지 않는다.
 *
 * ⚠️ 이 함수는 {@link assertImageBytes} 를 통과한 바이트에만 쓴다. 그 관문이 PNG·JPEG 아닌
 * 것을 이미 걸렀으므로 `image/jpeg` 로 떨어지는 값은 실제로 JPEG 다.
 */
export function toImageDataUri(buffer: Buffer): string {
  const mime: (typeof NFT_IMAGE_MIME_TYPES)[number] = startsWith(
    buffer,
    PNG_MAGIC,
  )
    ? 'image/png'
    : 'image/jpeg';

  return `data:${mime};base64,${buffer.toString('base64')}`;
}

const BaseImageInterceptor: Type<NestInterceptor> = FileInterceptor(
  NFT_IMAGE_FIELD,
  {
    // 🔴 **한도를 여기에 거는 것이 본체다.** 초과분을 다 받아 놓고 재는 것이 아니라
    // busboy 가 스트림 도중 끊는다. `files: 1` 은 파일 여러 개를 보내는 요청을 막는다.
    limits: { fileSize: NFT_IMAGE_MAX_BYTES, files: 1 },
    fileFilter: (_req, file, callback) => {
      const allowed = (NFT_IMAGE_MIME_TYPES as readonly string[]).includes(
        file.mimetype,
      );
      callback(allowed ? null : unsupportedType(), allowed);
    },
  },
);

/**
 * 업로드 파일 한 개를 받는 인터셉터 (S15P21A503-758).
 *
 * ## 왜 `FileInterceptor` 를 그냥 쓰지 않고 감싸나
 *
 * 크기를 넘긴 요청에 대해 Nest 가 던지는 것은 `PayloadTooLargeException`(**413**)이다.
 * 그런데 전역 필터의 `STATUS_FALLBACK_CODE` 에 413 이 없어서 그대로 나가면
 * **`INTERNAL_ERROR` 로 둔갑한다** — 사용자 잘못인 요청이 서버 오류로 보이고, 화면은
 * "사진이 너무 큽니다" 를 말할 근거를 잃는다.
 *
 * 그래서 여기서 우리 코드로 바꾼다. 413·415 를 새로 쓰지 않는 이유는 `api_convention.md`
 * §2 의 상태 코드 표에 그 둘이 없기 때문이다 — 형식·크기 위반은 400 이다.
 */
@Injectable()
export class NftImageInterceptor extends BaseImageInterceptor {
  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    try {
      return (await super.intercept(context, next)) as Observable<unknown>;
    } catch (cause) {
      if (cause instanceof PayloadTooLargeException) {
        throw new AppException(
          ERROR_CODES.NFT_IMAGE_TOO_LARGE,
          HttpStatus.BAD_REQUEST,
          '사진은 5MB 이하만 올릴 수 있습니다.',
          { field: NFT_IMAGE_FIELD, maxBytes: NFT_IMAGE_MAX_BYTES },
        );
      }
      throw cause;
    }
  }
}
