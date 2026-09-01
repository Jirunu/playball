import { keccak256, toUtf8Bytes } from 'ethers';

// 이벤트 표시용 메타데이터의 온체인 커밋 해시.
//
// 컨트랙트는 이 해시를 **받아서 저장만** 한다 — 해싱을 하지 않는다(합의 가이드 D1).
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

/**
 * 해시 대상의 직렬화 형태 — **합의 가이드 D7 이 정한 바이트열 규칙이다.**
 *
 * 키 이름이 한 글자인 것도, 이 순서인 것도 규칙의 일부다. JSON 은 키 순서·공백·이스케이프에
 * 따라 바이트가 달라지는데, 가이드가 **키 이름과 순서를 고정**하고 공유 함수 하나를 양쪽이
 * import 하는 것으로 그 여지를 닫았다. 여기서 순서를 바꾸면 그 전제가 깨진다.
 *
 * `JSON.stringify` 는 객체 리터럴의 삽입 순서를 그대로 쓰므로, 이 인터페이스의 필드 순서가
 * 곧 출력 순서다.
 */
interface HashPayload {
  /** title */
  t: string;
  /** description — null 은 '' 로 */
  d: string;
  /** labels */
  l: string[];
  /** startsAt — 유닉스 초 정수 */
  s: number;
}

export function computeMetadataHash(meta: EventMetadata): string {
  const payload: HashPayload = {
    t: meta.title,
    d: meta.description ?? '',
    l: meta.labels,
    // 온체인은 초 단위다. 밀리초를 그대로 넘기는 사고를 이 한 줄에서 끝낸다.
    s: Math.floor(meta.startsAt.getTime() / 1000),
  };

  return keccak256(toUtf8Bytes(JSON.stringify(payload)));
}
