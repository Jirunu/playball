import { applyDecorators, Type } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';
import { ApiProperty } from '@nestjs/swagger';
import { ERROR_CODES } from '../errors/codes';

/**
 * @file Swagger 응답 봉투 데코레이터 (Swagger Envelope Decorators)
 * @description ResponseInterceptor가 감싸는 전역 응답 봉투 구조({ success: true, data: T } 및 { success: false, error: ... })를
 * OpenAPI(Swagger) 문서 스펙에 정확하게 동기화하기 위한 커스텀 데코레이터 및 DTO를 제공한다.
 */

/**
 * 표준 에러 응답 본문 모델 (OpenAPI 문서화용).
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
 * 본문 데이터가 없는 성공 응답을 `{ success: true, data: null }` 로 문서화한다.
 * 클라이언트의 일관된 JSON 파싱 계약을 지원하기 위해 204 대신 200 + null 본문 구조를 사용한다.
 *
 * @param description 응답 설명
 * @param status HTTP 상태 코드 (기본값 200)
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
