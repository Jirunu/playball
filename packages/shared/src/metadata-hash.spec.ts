import { computeMetadataHash, type EventMetadata } from './metadata-hash';

// 이 함수의 존재 이유는 "-177 과 -178 이 같은 값을 낸다" 다.
// 그러므로 검증할 것은 결정성과, 필드가 하나라도 다르면 해시가 갈라지는지다.

function meta(overrides: Partial<EventMetadata> = {}): EventMetadata {
  return {
    title: '두산 vs LG',
    description: '2026 KBO 정규시즌',
    labels: ['두산', 'LG'],
    startsAt: new Date('2026-09-01T09:00:00.000Z'),
    ...overrides,
  };
}

describe('computeMetadataHash', () => {
  it('bytes32 를 0x + 64자 hex 로 돌려준다', () => {
    // betting_events.metadataHash 가 VarChar(66) 이다 — 0x + 64.
    expect(computeMetadataHash(meta())).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it('같은 입력이면 같은 해시다', () => {
    expect(computeMetadataHash(meta())).toBe(computeMetadataHash(meta()));
  });

  it('null 과 빈 문자열 설명이 같은 해시를 낸다', () => {
    // ERD 가 nullable 이라 양쪽이 다 들어온다. 다른 해시가 나오면
    // 같은 이벤트가 두 값을 갖게 되고 -178 의 대조가 랜덤하게 실패한다.
    expect(computeMetadataHash(meta({ description: null }))).toBe(
      computeMetadataHash(meta({ description: '' })),
    );
  });

  it('같은 초 안의 다른 밀리초는 같은 해시를 낸다', () => {
    // 온체인은 초 단위다. 밀리초가 해시에 반영되면 DB 의 Timestamptz(3) 를
    // 왕복한 값과 재계산 값이 어긋난다.
    expect(
      computeMetadataHash(
        meta({ startsAt: new Date('2026-09-01T09:00:00.000Z') }),
      ),
    ).toBe(
      computeMetadataHash(
        meta({ startsAt: new Date('2026-09-01T09:00:00.999Z') }),
      ),
    );
  });

  describe('필드가 하나라도 다르면 해시가 갈라진다', () => {
    const base = computeMetadataHash(meta());

    it.each<[string, Partial<EventMetadata>]>([
      ['제목', { title: '두산 vs 롯데' }],
      ['설명', { description: '2026 KBO 포스트시즌' }],
      ['라벨 내용', { labels: ['두산', '키움'] }],
      ['라벨 개수', { labels: ['두산', 'LG', '무승부'] }],
      ['시작 시각(초)', { startsAt: new Date('2026-09-01T09:00:01.000Z') }],
    ])('%s 이 다르면 다른 해시', (_label, overrides) => {
      expect(computeMetadataHash(meta(overrides))).not.toBe(base);
    });

    it('라벨 순서가 다르면 다른 해시', () => {
      // optionIndex 가 라벨 순서로 정해진다. 순서에 둔감하면
      // "두산 승" 에 걸린 베팅이 "LG 승" 으로 정산될 수 있다.
      expect(computeMetadataHash(meta({ labels: ['LG', '두산'] }))).not.toBe(
        base,
      );
    });
  });

  it('필드 경계가 모호해지지 않는다', () => {
    // 길이 접두사 없이 이어 붙이면 ('ab','c') 와 ('a','bc') 가 같은 바이트가 된다.
    // ABI 인코딩을 쓰는 이유가 이것이므로 실제로 갈라지는지 확인한다.
    const left = computeMetadataHash(meta({ title: 'ab', description: 'c' }));
    const right = computeMetadataHash(meta({ title: 'a', description: 'bc' }));

    expect(left).not.toBe(right);
  });

  it('라벨이 비어 있어도 계산된다', () => {
    // 선택지 개수는 온체인 로그가 확정한다. 0개 입력이 던지지는 않아야 한다.
    expect(computeMetadataHash(meta({ labels: [] }))).toMatch(
      /^0x[0-9a-f]{64}$/,
    );
  });
});
