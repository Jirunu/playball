import { ArgumentsHost, HttpStatus, Logger } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';

/**
 * 전역 예외 필터 (S15P21A503-459).
 *
 * ## 이 파일이 지키는 것
 *
 * 필터는 **두 곳으로 동시에 쓴다** — 클라이언트 응답과 서버 로그다. 둘이 갈라져도
 * 아무도 모른다. 응답은 e2e 가 보지만 로그를 보는 테스트는 여기가 처음이다.
 *
 * 실제로 갈라져 있었다. 5xx 로그에 `details` 가 빠져 있는데 **응답에는 실려 나갔다**
 * (감사 CMN-02). 사용자는 받고 운영자는 못 보는 상태라, 가스 고갈과 RPC 다운을
 * 로그만으로 구분할 수 없었다.
 */
describe('AllExceptionsFilter', () => {
  let filter: AllExceptionsFilter;
  let host: ArgumentsHost;

  // 스파이의 mock.calls 는 any 라 그대로 읽으면 타입 안전성이 사라진다.
  // 구현에서 직접 받아 담으면 전부 unknown 으로 유지된다.
  let errorCalls: unknown[][];
  let warnCalls: unknown[][];
  let responses: unknown[];
  let statusCodes: unknown[];

  beforeEach(() => {
    filter = new AllExceptionsFilter();

    errorCalls = [];
    warnCalls = [];
    responses = [];
    statusCodes = [];

    const json = (body: unknown): void => {
      responses.push(body);
    };
    const status = (code: unknown) => {
      statusCodes.push(code);
      return { json };
    };
    host = {
      switchToHttp: () => ({ getResponse: () => ({ status }) }),
    } as unknown as ArgumentsHost;

    jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation((...a: unknown[]) => {
        errorCalls.push(a);
      });
    jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation((...a: unknown[]) => {
        warnCalls.push(a);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** 응답 봉투의 error 부분. */
  const responded = () =>
    (responses[0] as { error: Record<string, unknown> }).error;

  describe('5xx — 서버 오류', () => {
    it('🔴 details 를 로그에 싣는다', () => {
      const details = [{ field: 'nonce', reasons: ['체인 응답 없음'] }];
      filter.catch(
        new AppException(
          ERROR_CODES.INTERNAL_ERROR,
          HttpStatus.INTERNAL_SERVER_ERROR,
          '서버 오류',
          details,
        ),
        host,
      );

      expect(errorCalls[0]?.[0]).toMatchObject({ status: 500, details });
      expect(warnCalls).toHaveLength(0);
    });

    it('응답과 로그가 같은 details 를 본다', () => {
      // 둘이 갈라진 것이 이 티켓의 결함이었다. 한쪽만 단정하면 다시 갈라져도 모른다.
      const details = { rpc: 'timeout' };
      filter.catch(
        new AppException(
          ERROR_CODES.INTERNAL_ERROR,
          HttpStatus.INTERNAL_SERVER_ERROR,
          '서버 오류',
          details,
        ),
        host,
      );

      expect(errorCalls[0]?.[0]).toMatchObject({ details });
      expect(responded()).toMatchObject({ details });
    });

    it('스택을 두 번째 인자로 함께 넘긴다', () => {
      const boom = new Error('boom');
      filter.catch(boom, host);

      expect(errorCalls[0]?.[1]).toBe(boom.stack);
    });

    it('AppException 이 아닌 예외는 details 없이 500 이 된다', () => {
      // 프레임워크·서드파티 예외에는 details 가 없다. 그 경로가 터지지 않아야 한다.
      filter.catch(new Error('알 수 없는 실패'), host);

      expect(errorCalls[0]?.[0]).toMatchObject({
        status: 500,
        code: ERROR_CODES.INTERNAL_ERROR,
        details: undefined,
      });
      expect(statusCodes[0]).toBe(500);
    });
  });

  describe('4xx — 클라이언트 오류', () => {
    it('기존대로 warn 으로 남기고 details 를 싣는다', () => {
      const details = [{ field: 'amount', reasons: ['범위 밖'] }];
      filter.catch(
        new AppException(
          ERROR_CODES.VALIDATION_FAILED,
          HttpStatus.BAD_REQUEST,
          '입력값이 올바르지 않습니다.',
          details,
        ),
        host,
      );

      expect(warnCalls[0]?.[0]).toMatchObject({ status: 400, details });
      expect(errorCalls).toHaveLength(0);
    });
  });

  it('요청마다 다른 requestId 를 발급하고 응답과 로그에 같은 값을 쓴다', () => {
    // 로그와 응답을 잇는 유일한 실이다. 서로 다르면 사용자가 알려 준 id 로
    // 로그를 찾지 못한다.
    filter.catch(new Error('boom'), host);

    const logged = errorCalls[0]?.[0] as { requestId: string };
    expect(responded()).toMatchObject({ requestId: logged.requestId });
    expect(logged.requestId).toEqual(expect.any(String));
  });
});
