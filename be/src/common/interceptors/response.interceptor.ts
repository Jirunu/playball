import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { map, Observable } from 'rxjs';

// bigint 는 JSON.stringify 가 못 다룬다. 문자열로 바꿔 통과시킨다.
// number 로 바꾸면 안 된다 — uint256 값이 조용히 정밀도를 잃는다.
function serialize(value: unknown): unknown {
  if (value === undefined) return null;
  const parsed: unknown = JSON.parse(
    JSON.stringify(value, (_key: string, v: unknown) =>
      typeof v === 'bigint' ? v.toString() : v,
    ),
  );
  return parsed;
}

@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next
      .handle()
      .pipe(map((data) => ({ success: true as const, data: serialize(data) })));
  }
}
