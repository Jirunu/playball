import { applyDecorators, Type } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { ApiProperty } from '@nestjs/swagger';
import { ERROR_CODES } from '../errors/codes';

// 이 파일이 존재하는 이유.
//
// 컨트롤러는 `{ db: 'ok' }` 를 반환하지만 실제로 나가는 응답은
// `{ success: true, data: { db: 'ok' } }` 다 — ResponseInterceptor 가 전역으로 감싸기 때문이다.
// Swagger 는 컨트롤러의 반환 타입만 보므로, 아무것도 하지 않으면 문서에 `{ db: 'ok' }` 라고 적힌다.
// **틀린 문서는 없는 문서보다 나쁘다** — 프론트가 그걸 믿고 `response.db` 를 읽으면 undefined 다.
//
// 엔드포인트마다 스키마를 손으로 쓰면 30개에 같은 코드를 30번 쓰게 되고 봉투가 바뀌면 30군데를
// 고쳐야 한다. 그래서 봉투를 여기 한 곳에 두고 데코레이터로 붙인다.

/**
 * 에러 응답 본문.
 *
 * 팀 API 컨벤션이 요구하는 것은 `{ code, message, details?, requestId }` 다.
 * 넷 다 채워졌다 — `requestId` 는 S15P21A503-232 가 넣었다.
 */
export class ApiErrorBody {
  @ApiProperty({
    description: '에러 코드. 화면 분기는 message 가 아니라 이 값으로 한다.',
    enum: Object.values(ERROR_CODES),
    example: ERROR_CODES.NOT_FOUND,
  })
  code!: string;

  @ApiProperty({
    description:
      '사람이 읽는 설명. 5xx 는 내부 정보를 흘리지 않으려고 비워서 보낸다.',
    required: false,
    example: '요청한 리소스를 찾을 수 없습니다.',
  })
  message?: string;

  @ApiProperty({
    description:
      '필드 단위 상세. VALIDATION_FAILED 에서 어느 필드가 왜 틀렸는지 알린다. ' +
      '그 외의 에러에는 대개 없다.',
    required: false,
    example: [{ field: 'value', reasons: ['value should not be empty'] }],
  })
  details?: unknown;

  @ApiProperty({
    description:
      '이 요청의 식별자. **문의가 들어오면 이 값으로 서버 로그를 찾는다.** ' +
      '같은 값이 서버 로그에도 남으므로 화면과 로그를 잇는 끈이다. ' +
      '요청마다 새로 만들어지고 성공 응답에는 실리지 않는다.',
    example: '3f2b8c1e-5a7d-4e91-b0c6-8d2f4a1e9b73',
  })
  requestId!: string;
}

export class ApiErrorResponse {
  @ApiProperty({ example: false })
  success!: false;

  @ApiProperty({ type: ApiErrorBody })
  error!: ApiErrorBody;
}

/**
 * 성공 응답을 `{ success: true, data: <model> }` 로 문서화한다.
 *
 * @example
 * ```ts
 * @Get()
 * @ApiEnvelope(HealthResponseDto, { description: 'DB 연결까지 확인한다' })
 * check(): Promise<HealthResponseDto> { ... }
 * ```
 */
export function ApiEnvelope<TModel extends Type<unknown>>(
  model: TModel,
  options?: { status?: number; description?: string },
) {
  return applyDecorators(
    // getSchemaPath 로 참조하려면 모델이 문서에 등록돼 있어야 한다.
    // 컨트롤러가 이 타입을 직접 반환하지 않으므로(인터셉터가 감싼다) 자동 수집이 안 된다.
    ApiExtraModels(model),
    ApiResponse({
      status: options?.status ?? 200,
      description: options?.description,
      schema: {
        allOf: [
          {
            properties: {
              success: { type: 'boolean', enum: [true] },
            },
            required: ['success'],
          },
          {
            properties: { data: { $ref: getSchemaPath(model) } },
            required: ['data'],
          },
        ],
      },
    }),
  );
}

/**
 * 돌려줄 것이 없는 성공 응답을 `{ success: true, data: null }` 로 문서화한다.
 *
 * **204 No Content 를 쓰지 않는 이유가 이 데코레이터의 존재 이유다.** 프론트의
 * `apiRequest` 는 모든 응답에 `response.json()` 을 시도하고, 본문이 없으면
 * `UNEXPECTED_RESPONSE` 로 던진다(`fe/src/app/api/client.ts`). 그래서 빈 응답도
 * 200 에 봉투를 실어 보내야 하고, `ResponseInterceptor` 가 `undefined` 를 `null` 로 바꾼다.
 *
 * 첫 사용처는 로그아웃(S15P21A503-170)이다.
 *
 * @example `@ApiEmptyEnvelope('로그아웃 성공')`
 */
export function ApiEmptyEnvelope(description: string, status = 200) {
  return ApiResponse({
    status,
    description,
    schema: {
      properties: {
        success: { type: 'boolean', enum: [true] },
        // OpenAPI 3.1 의 'null' 타입이다. @nestjs/swagger 11 이 3.1 을 낸다.
        data: { type: 'null' },
      },
      required: ['success', 'data'],
    },
  });
}

/**
 * 실패 응답을 문서에 추가한다. 한 엔드포인트에 여러 번 붙일 수 있다.
 *
 * @example `@ApiErrorEnvelope(400, '형식이 올바르지 않다')`
 */
export function ApiErrorEnvelope(status: number, description: string) {
  return applyDecorators(
    ApiResponse({ status, description, type: ApiErrorResponse }),
  );
}
