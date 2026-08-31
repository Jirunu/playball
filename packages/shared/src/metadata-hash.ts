import { AbiCoder, keccak256 } from 'ethers';

// 이벤트 표시용 메타데이터의 온체인 커밋 해시.
//
// 컨트랙트는 이 해시를 **받아서 저장만** 한다 — 해싱을 하지 않는다(S15P21A503-176).
// 그래서 이 함수는 순수 오프체인 자산이고, 소비자는 둘이다.
//   S15P21A503-177  관리자 이벤트 생성 API — 커밋할 해시를 만든다
//   S15P21A503-178  생성 인덱서 핸들러   — 대기소의 메타로 재계산해 온체인 값과 대조한다
//
// **두 곳이 반드시 이 함수를 써야 한다.** 구현이 둘이 되면 "대조" 라는 행위가 성립하지 않고,
// 표시 메타가 바꿔치기된 것을 검출하는 장치가 사라진다.

export interface EventMetadata {
  title: string;
  /**
   * ERD 에서 nullable. null 과 '' 이 다른 해시를 내면 같은 이벤트가 두 값을 갖게 되므로
   * 빈 문자열로 정규화해 해싱한다.
   */
  description: string | null;
  /** optionIndex 순서대로. **배열 순서가 해시에 들어간다** — 순서가 다르면 다른 해시다. */
  labels: string[];
  startsAt: Date;
}

const CODER = AbiCoder.defaultAbiCoder();

// JSON 직렬화를 쓰지 않는 이유: 키 순서·공백·유니코드 이스케이프에 따라 바이트가 달라진다.
// "양쪽이 같은 값을 내야 한다" 가 존재 이유인 함수에서 그 여지를 남기면 안 된다.
// ABI 인코딩은 길이 접두사가 붙어 필드 경계가 모호해지지 않는다 —
// ('ab', 'c') 와 ('a', 'bc') 가 같은 바이트가 되는 문제가 없다.
const TYPES = ['string', 'string', 'string[]', 'uint64'] as const;

export function computeMetadataHash(meta: EventMetadata): string {
  const encoded = CODER.encode(TYPES, [
    meta.title,
    meta.description ?? '',
    meta.labels,
    // 온체인은 초 단위다. 밀리초를 그대로 넘기는 사고를 이 한 줄에서 끝낸다.
    BigInt(Math.floor(meta.startsAt.getTime() / 1000)),
  ]);

  return keccak256(encoded);
}
