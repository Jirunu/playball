/**
 * @file raw-params
 * @description `$executeRaw` 목에 실린 파라미터를 타입 있는 값으로 꺼낸다.
 *
 * 잔액·예약 갱신은 `src/balance/ledger.ts` 가 **태그드 템플릿 한 문장**으로 한다
 * (S15P21A503-355). 목이 받는 인자는 `(문자열 조각 배열, ...값)` 이라, 무엇이 실렸는지
 * 보려면 첫 인자를 떼어내야 한다.
 *
 * `jest.Mock.mock.calls` 가 `any[]` 라서 그대로 인덱싱하면 `no-unsafe-member-access` 에
 * 걸린다. 억제 주석을 붙이는 대신 꺼내는 자리를 한 곳으로 모은다 —
 * `indexer/handlers/bet.spec.ts` 의 `firstCall` 이 같은 이유로 있는 함수다.
 */

/**
 * @param mock - `$executeRaw` 자리에 세운 목
 * @param call - 몇 번째 호출인지 (기본 0)
 * @returns 문장에 실린 파라미터들. 호출이 없으면 빈 배열
 */
export function rawParams(mock: jest.Mock, call = 0): unknown[] {
  const calls = mock.mock.calls as unknown[][];
  return (calls[call] ?? []).slice(1);
}
