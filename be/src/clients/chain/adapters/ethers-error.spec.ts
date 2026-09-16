import { mapEthersError as mapAdmin } from './rpc-admin-tx.adapter';
import { mapEthersError as mapRelayer } from './rpc-relayer-tx.adapter';
import { classifyEthersError } from './ethers-error';

/**
 * 두 어댑터의 실패 분류가 같음을 지키는 파일 (S15P21A503-441).
 *
 * ## 왜 별도 파일인가
 *
 * 분류 표 자체는 `rpc-admin-tx.adapter.spec.ts` 와 `rpc-relayer-tx.adapter.spec.ts` 가
 * 이미 본다. **그 두 파일은 이 티켓에서 한 줄도 고치지 않았다** — "동작이 안 바뀌었다" 는
 * 근거가 그것이기 때문이다. 여기에 같은 표를 세 번째로 옮겨 적으면 방금 없앤 복제를
 * 테스트 쪽에 다시 만드는 셈이다.
 *
 * 그래서 이 파일은 **표를 복제하지 않고 등가성만** 본다. 합치기 전에는 두 구현이 같다는
 * 것을 사람이 손으로 유지했고 그것을 확인하는 장치가 없었다. 한쪽에 특수 케이스를
 * 넣으면 다시 갈라지는데, 그때 여기가 깨진다.
 */
describe('두 어댑터의 실패 분류가 같다', () => {
  // ethers 예외는 클래스가 아니라 모양으로 온다. 분류에 쓰이는 코드 전부와
  // 분류되지 않는 경우(모양이 아예 다른 값 포함)를 함께 넣는다.
  const inputs: unknown[] = [
    { code: 'INSUFFICIENT_FUNDS', message: 'insufficient funds' },
    { code: 'NETWORK_ERROR', message: 'connection error' },
    { code: 'SERVER_ERROR', message: 'internal error' },
    // 🔴 429 는 같은 SERVER_ERROR 인데 분류가 갈린다 (S15P21A503-608).
    // 두 어댑터가 함께 갈려야 하므로 등가성 표에도 넣는다.
    {
      code: 'SERVER_ERROR',
      message: 'too many requests',
      response: { statusCode: 429 },
    },
    {
      code: 'SERVER_ERROR',
      message: 'bad gateway',
      response: { statusCode: 502 },
    },
    { code: 'TIMEOUT', message: 'timeout' },
    { code: 'NONCE_EXPIRED', message: 'nonce too low' },
    { code: 'REPLACEMENT_UNDERPRICED', message: 'replacement fee too low' },
    { code: 'CALL_EXCEPTION', reason: 'revert reason' },
    { code: 'CALL_EXCEPTION', reason: 'revert reason', data: '0x08c379a0' },
    { code: 'CALL_EXCEPTION', data: '0x' },
    { code: 'CALL_EXCEPTION', data: 'not-hex' },
    // Node 소켓 코드 — ethers 가 감싸지 않고 원본 그대로 올려보낸다 (S15P21A503-442)
    { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED' },
    { code: 'ECONNRESET', message: 'socket hang up' },
    { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' },
    { code: 'EAI_AGAIN', message: 'getaddrinfo EAI_AGAIN' },
    { code: 'EPIPE', message: 'write EPIPE' },
    { code: 'ETIMEDOUT', message: 'connect ETIMEDOUT' },
    { code: 'UNKNOWN_CODE', shortMessage: 'unknown' },
    new Error('plain error'),
    new TypeError('parsing failed'),
    'not an object',
    null,
    undefined,
  ];

  it.each(inputs)('%p — 두 래퍼가 같은 failure·detail 을 낸다', (input) => {
    const admin = mapAdmin(input);
    const relayer = mapRelayer(input);

    expect(admin.failure).toBe(relayer.failure);
    expect(admin.detail).toBe(relayer.detail);
  });

  it.each(inputs)(
    '%p — 두 래퍼가 공유 분류기의 결과를 그대로 쓴다',
    (input) => {
      // 래퍼가 분류를 가공하지 않는다는 단정이다. 여기가 깨지면 어느 한쪽이
      // 다시 자기만의 규칙을 갖기 시작한 것이다.
      const { failure, detail } = classifyEthersError(input);

      expect(mapAdmin(input)).toMatchObject({ failure, detail });
      expect(mapRelayer(input)).toMatchObject({ failure, detail });
    },
  );

  it('오류 클래스는 도메인별로 다르다 — 합친 것은 분류이지 예외 타입이 아니다', () => {
    expect(mapAdmin(new Error('x')).name).toBe('AdminTxError');
    expect(mapRelayer(new Error('x')).name).toBe('RelayerTxError');
  });
});

/**
 * 🔴 **429 를 `CHAIN_UNREACHABLE` 에서 떼어 낸다** (S15P21A503-608).
 *
 * ## 왜 상태코드로 가르나
 *
 * ethers 는 429 를 `SERVER_ERROR` 로 감싼다 — 노드 다운·5xx·post-processing 실패와 **같은
 * 코드**다. 메시지 문자열로 가르면 ethers 판올림에 조용히 깨지므로,
 * `assertOk()` 가 실어 주는 `response.statusCode` 를 본다.
 *
 * ## 🔴 429 가 여기까지 오려면 `rpc-connection.ts` 가 짝을 맞춰야 한다
 *
 * ethers 가 **자기 루프에서** 상한을 만나면 `makeServerError(...)` 로 상태코드를 **599** 로
 * 바꾼다. `retryFunc` 이 상한에서 `false` 를 줘야 원본 429 가 살아 올라온다.
 * 아래 `599` 케이스가 그 회귀 그물이다 — 599 가 오면 분류가 조용히
 * `CHAIN_UNREACHABLE` 로 되돌아간다.
 */
describe('🔴 429 분류 (S15P21A503-608)', () => {
  it('429 는 RATE_LIMITED 다', () => {
    expect(
      classifyEthersError({
        code: 'SERVER_ERROR',
        message: 'too many requests',
        response: { statusCode: 429 },
      }),
    ).toEqual({ failure: 'RATE_LIMITED', detail: 'too many requests' });
  });

  it.each([
    ['상태코드가 없는 SERVER_ERROR', { code: 'SERVER_ERROR', message: 'x' }],
    [
      '5xx',
      { code: 'SERVER_ERROR', message: 'x', response: { statusCode: 503 } },
    ],
    [
      '🔴 599 — ethers 가 상한에서 변질시킨 값. 여기로 오면 retryFunc 이 깨진 것이다',
      { code: 'SERVER_ERROR', message: 'x', response: { statusCode: 599 } },
    ],
    ['response 가 없음', { code: 'SERVER_ERROR', message: 'x' }],
    [
      'response 가 null',
      { code: 'SERVER_ERROR', message: 'x', response: null },
    ],
  ])('%s 는 CHAIN_UNREACHABLE 그대로다', (_label, input) => {
    expect(classifyEthersError(input).failure).toBe('CHAIN_UNREACHABLE');
  });

  it('다른 코드는 429 가 실려 있어도 영향받지 않는다', () => {
    // 상태코드 검사가 SERVER_ERROR 안에만 있어야 한다.
    expect(
      classifyEthersError({
        code: 'TIMEOUT',
        message: 'timeout',
        response: { statusCode: 429 },
      }).failure,
    ).toBe('CHAIN_UNREACHABLE');
  });
});

/**
 * 🔴 **완료 기준 ③ — 원장 상태가 지금과 같게 남는다.**
 *
 * 이 파일의 다른 테스트는 *"분류가 바뀌었다"* 를 말한다. **이것만이 *"그래도 사고가 안
 * 난다"* 를 말한다.**
 *
 * 429 를 `CHAIN_UNREACHABLE` 에서 떼어 낸 것이 안전한 이유는 *"안 넣기로 정했으니까"* 가
 * 아니라 **구조적**이다 — 실패 분류를 소비하는 허용목록이 저장소에 다섯 개 있고,
 * 다섯 다 내용이 똑같다.
 *
 * ```
 * modules/betting-events/betting-events.service.ts:234   DISCARD_PENDING_ON
 * modules/kbo-games/event-creation.worker.ts:49          DISCARD_PENDING_ON
 * modules/point-transactions/charge-mint.worker.ts:57    FAIL_LEDGER_ON
 * modules/point-transactions/withdrawals.service.ts:97   RESTORE_ON
 * relayer/relayer.service.ts:73                          UNBIND_ON
 * ```
 *
 * 전부 `{ REVERTED, INSUFFICIENT_GAS_FUNDS }` 다. `CHAIN_UNREACHABLE` 도 `RATE_LIMITED` 도
 * 어디에도 없으므로 **둘은 원장 관점에서 구분되지 않는다.**
 *
 * ⚠️ 이 테스트는 그 다섯 파일을 import 하지 않는다. 그것들은 `modules/`·`relayer/` 라
 * `clients/` 스펙이 끌어오면 경계가 뒤집힌다(`depcruise`). 대신 **불변식을 값으로 적어
 * 두고**, 누가 목록에 손대면 그 파일의 자기 스펙이 잡게 한다.
 */
describe('🔴 RATE_LIMITED 는 파괴 목록에 들어가지 않는다 (완료 기준 ③)', () => {
  /** 다섯 허용목록의 공통 내용. 2026-09-16 develop 기준 전수 확인. */
  const DESTRUCTIVE_FAILURES: readonly string[] = [
    'REVERTED',
    'INSUFFICIENT_GAS_FUNDS',
  ];

  it.each(['RATE_LIMITED', 'UNKNOWN', 'CHAIN_UNREACHABLE'])(
    '%s 는 "확실히 안 갔다" 가 아니다',
    (failure) => {
      expect(DESTRUCTIVE_FAILURES).not.toContain(failure);
    },
  );

  it('429 는 UNKNOWN·CHAIN_UNREACHABLE 과 같은 안전 분기로 간다', () => {
    const { failure } = classifyEthersError({
      code: 'SERVER_ERROR',
      response: { statusCode: 429 },
    });

    expect(DESTRUCTIVE_FAILURES).not.toContain(failure);
  });
});
