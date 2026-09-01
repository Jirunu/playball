import {
  REJECT_REASONS,
  REJECT_REASON_MESSAGES,
  rejectReasonFromNumber,
} from './reject-reasons';

// 이 표는 A(컨트랙트)·B(인덱서·릴레이어)·C(API·화면) 셋이 함께 본다.
// 번호가 어긋나면 사용자가 엉뚱한 문구를 보고, 그 사실을 아무도 눈치채지 못한다.
describe('거절 사유 표', () => {
  // 합의 가이드 §4-5 원문. 번호와 문구를 여기 박아 둬서, 표를 손대면 테스트가 깨진다.
  const GUIDE: ReadonlyArray<readonly [number, string]> = [
    [1, '서명을 확인할 수 없습니다'],
    [2, '요청이 만료되었습니다. 다시 시도해 주세요'],
    [3, '이미 처리된 요청입니다'],
    [4, '마감된 이벤트입니다'],
    [5, '이미 참여한 이벤트입니다'],
    [6, '베팅 가능 범위를 벗어났습니다'],
    [7, '포인트가 부족합니다'],
    [8, '이미 수령했습니다'],
    [9, '수령할 금액이 없습니다'],
  ];

  it.each(GUIDE)('reason %i 의 문구가 가이드와 같다', (reason, message) => {
    const found = REJECT_REASONS.find((r) => r.reason === reason);

    expect(found).toBeDefined();
    expect(found?.message).toBe(message);
  });

  it('번호가 1부터 9까지 빠짐없이 이어진다', () => {
    // 번호는 온체인 uint8 이다. 구멍이 생기면 컨트랙트가 그 번호를 쓸 때 매핑이 없다.
    expect(REJECT_REASONS.map((r) => r.reason)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  it('코드가 서로 겹치지 않는다', () => {
    // 코드가 failReason 에 저장되므로 겹치면 두 사유를 구분할 수 없다.
    const codes = REJECT_REASONS.map((r) => r.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('모든 코드에 문구가 있다', () => {
    for (const { code, message } of REJECT_REASONS) {
      expect(REJECT_REASON_MESSAGES[code]).toBe(message);
    }
  });

  it('failReason 컬럼 폭(255)에 들어간다', () => {
    // bets.failReason 은 VarChar(255) 다. 코드를 저장하므로 여유가 크지만,
    // 누가 문구를 넣기로 바꿔도 넘치지 않는지 함께 본다.
    for (const { code, message } of REJECT_REASONS) {
      expect(code.length).toBeLessThanOrEqual(255);
      expect(message.length).toBeLessThanOrEqual(255);
    }
  });

  describe('rejectReasonFromNumber', () => {
    it('온체인 번호를 코드로 옮긴다', () => {
      expect(rejectReasonFromNumber(7)).toBe('INSUFFICIENT_BALANCE');
      expect(rejectReasonFromNumber(1)).toBe('SIGNATURE_INVALID');
    });

    it('모르는 번호에 던지지 않고 undefined 를 준다', () => {
      // 컨트랙트가 먼저 사유를 늘리고 백엔드가 나중에 따라가는 것이 정상 순서다.
      // 여기서 던지면 인덱서가 멈춰 원장 적재가 통째로 막힌다.
      expect(rejectReasonFromNumber(0)).toBeUndefined();
      expect(rejectReasonFromNumber(10)).toBeUndefined();
      expect(rejectReasonFromNumber(255)).toBeUndefined();
    });
  });
});
