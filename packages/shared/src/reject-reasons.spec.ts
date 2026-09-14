import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  REJECT_REASONS,
  REJECT_REASON_MESSAGES,
  SERVER_REJECT_REASONS,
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

  // ── 서버 발행 사유 (S15P21A503-458) ──────────────────────────
  describe('서버 발행 사유', () => {
    it('🔴 SOFT_CLAWBACK 이 문구로 옮겨진다', () => {
      // 없으면 FE 가 폴백으로 떨어져 "온체인 반영에 실패했습니다" 를 보여 준다.
      // 체인은 이 일에 관여한 적이 없으므로 **거짓 설명**이다.
      expect(REJECT_REASON_MESSAGES.SOFT_CLAWBACK).toBe(
        '충전이 완료되지 않아 참가가 취소되었습니다',
      );
      expect(REJECT_REASON_MESSAGES.SOFT_CLAWBACK).not.toContain('온체인');
    });

    it('🔴 온체인 번호표와 섞이지 않는다', () => {
      // 번호는 컨트랙트가 방출하는 값이다. 서버 사유에 번호를 주면
      // `rejectReasonFromNumber` 가 없는 온체인 사유를 있는 것처럼 돌려준다.
      expect(REJECT_REASONS).toHaveLength(9);
      for (const r of REJECT_REASONS) {
        expect(typeof r.reason).toBe('number');
      }
      for (const r of SERVER_REJECT_REASONS) {
        expect(r).not.toHaveProperty('reason');
      }
    });

    it('🔴 운영자용 표식은 카탈로그에 없다', () => {
      // `bets.failReason` 에는 STRANDED_MANUAL_REVIEW: · REORG_MANUAL_REVIEW: 도
      // 들어가지만 그것들은 `REJECTED` 가 아닌 행에 붙는 **운영자용**이다.
      // 이 표는 화면 문구로 번역되는 표라 들어오면 안 된다.
      for (const code of Object.keys(REJECT_REASON_MESSAGES)) {
        expect(code).not.toContain('MANUAL_REVIEW');
      }
    });

    it('두 표의 코드가 서로 겹치지 않는다', () => {
      // 겹치면 맵 병합에서 한쪽이 조용히 덮인다.
      const all = [
        ...REJECT_REASONS.map((r) => r.code),
        ...SERVER_REJECT_REASONS.map((r) => r.code),
      ];
      expect(new Set(all).size).toBe(all.length);
    });

    it('failReason 컬럼 폭(255)에 들어간다', () => {
      for (const { code, message } of SERVER_REJECT_REASONS) {
        expect(code.length).toBeLessThanOrEqual(255);
        expect(message.length).toBeLessThanOrEqual(255);
      }
    });
  });

  // ── 공용 거울 대조 (S15P21A503-558, 감사 XPT-01) ─────────────
  //
  // 컨트랙트 테스트는 `@app/shared` 를 import 하지 않는다. 전에는 그래서 이 표를 리터럴로
  // 옮겨 적었고, 표가 바뀌어도 컨트랙트 테스트는 옛 번호로 조용히 통과했다.
  // 이제는 `packages/test-vectors/eip712/reject-reasons.json` 을 상대 경로로 읽는다.
  // 여기서 그 거울이 이 표와 같은지 본다 — 갈라지면 be 레인이 깨진다.
  describe('공용 거울 대조', () => {
    interface RejectReasonVectors {
      reasons: ReadonlyArray<{ reason: number; code: string }>;
    }

    const MIRROR = JSON.parse(
      readFileSync(
        join(
          __dirname,
          '..',
          '..',
          'test-vectors',
          'eip712',
          'reject-reasons.json',
        ),
        'utf8',
      ),
    ) as RejectReasonVectors;

    it('거울이 번호·코드를 순서까지 그대로 옮겼다', () => {
      // 순서를 함께 보는 이유: 거울을 읽는 쪽이 번호로 집든 순번으로 집든 같아야 한다.
      expect(MIRROR.reasons).toEqual(
        REJECT_REASONS.map(({ reason, code }) => ({ reason, code })),
      );
    });

    it('거울에 문구가 들어오지 않는다', () => {
      // 문구는 화면의 것이고 컨트랙트 쪽 소비자가 쓰지 않는다. 거울에 넣으면
      // 한국어 문구의 사본이 하나 더 생기고, 위의 가이드 대조와 이중으로 관리된다.
      for (const entry of MIRROR.reasons) {
        expect(Object.keys(entry).sort()).toEqual(['code', 'reason']);
      }
    });

    it('🔴 서버 발행 사유가 거울에 섞이지 않는다', () => {
      // 번호 없는 사유가 번호표에 들어가면 rejectReasonFromNumber 가
      // **없는 온체인 사유**를 있는 것처럼 돌려준다.
      const serverCodes = SERVER_REJECT_REASONS.map((r) => r.code) as string[];

      for (const { code } of MIRROR.reasons) {
        expect(serverCodes).not.toContain(code);
      }
    });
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
