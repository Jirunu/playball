/**
 * @file response.interceptor.ts
 * @description 전역 공통 성공 응답 봉투 인터셉터.
 * 컨트롤러의 반환 데이터를 `{ success: true, data: ... }` 구조로 감싸며 BigInt를 문자열로 안전하게 직렬화한다.
 */

import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { map, Observable } from 'rxjs';

/**
 * BigInt 직렬화 처리기.
 * JavaScript의 기본 JSON.stringify는 BigInt를 지원하지 않으므로 문자열로 변환하여 정밀도 유실을 방지한다.
 */
function serialize(value: unknown): unknown {
  if (value === undefined) return null;
  const parsed: unknown = JSON.parse(
    JSON.stringify(value, (_key: string, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  );
  return parsed;
}

/**
 * 전역 응답 성공 봉투 인터셉터 (Global Response Envelope Interceptor).
 * 컨트롤러의 반환 데이터를 `{ success: true, data: ... }` 표준 봉투 구조로 감싸고 BigInt를 안전하게 직렬화한다.
 */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next
      .handle()
      .pipe(map((data) => ({ success: true as const, data: serialize(data) })));
  }
}
