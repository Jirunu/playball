/**
 * @file 베팅 이벤트 생성 판정 (S15P21A503-862)
 * @description 한 경기에 지금 이벤트를 만들 수 있는지와, 못 만드는 이유를 답한다.
 */

import type { KboGameStatus } from '@app/shared';
import { kstCalendarDate } from '../../common/time/kst';
import { EVENT_CLOSE_LEAD_MS } from './kbo-games.constants';

/** 이벤트를 만들 이유가 있는 유일한 상태. `event-creation.worker.ts` 와 같은 값이다. */
const SCHEDULED: KboGameStatus = 'SCHEDULED';

/**
 * 이벤트를 만들지 못하는 이유.
 *
 * **목록의 `reason` 과 POST 의 거절 사유가 이 목록 하나를 쓴다** — 티켓의 완료 기준 3 이다.
 * 사유를 에러 코드로 쪼개지 않는 이유가 이것이다. 쪼개면 두 경로의 어휘가 갈라진다.
 */
export const CREATION_BLOCK_REASONS = [
  /** 취소·종료된 경기. 이벤트를 만들 이유가 없다 */
  'NOT_SCHEDULED',
  /** 내일 이후 경기. 리드타임 면제가 무제한이 되지 않게 막는다 (머리말) */
  'TOO_EARLY',
  /** 마감(시작 30분 전)이 지났다. **어제 경기도 여기로 온다** */
  'CLOSE_PASSED',
  /** 이미 이벤트가 붙어 있다 */
  'EVENT_EXISTS',
  /** 전송했는데 인덱서가 아직 결합하지 않았다 */
  'PENDING_EXISTS',
] as const;

export type CreationBlockReason = (typeof CREATION_BLOCK_REASONS)[number];

/** 판정에 필요한 만큼의 경기. 대기 줄은 **개수만** 본다. */
export interface AssessableGame {
  status: string;
  gameDate: Date;
  startsAt: Date;
  bettingEventId: bigint | null;
  pendingMetadata: unknown[];
}

export type CreationAssessment =
  { creatable: true } | { creatable: false; reason: CreationBlockReason };

/**
 * 관리자가 이 경기에 지금 이벤트를 만들 수 있는가 (S15P21A503-862).
 *
 * ## 워커의 `where` 절과 무엇이 같고 무엇이 다른가
 *
 * 네 조건(`SCHEDULED` · 마감 전 · 이벤트 없음 · 대기 줄 없음)은 **같다.** 갈라지는 것은 둘이다.
 *
 * | | 워커 | 여기 |
 * |---|---|---|
 * | 생성 리드타임(6시간) | 후보 조건 | **없다 — 면제가 이 티켓의 전부** |
 * | 날짜 상한 | 없다 (리드타임이 대신한다) | **`TOO_EARLY`** |
 *
 * 🔴 **`TOO_EARLY` 가 없으면 면제가 아니라 무제한이 된다.** 그러면 되돌릴 수 없는 일이
 * 둘 일어난다. ① 생성 절차가 사전 정보를 **먼저** 수집하는데(`storeEmpty: true`), 하루 앞서
 * 만들면 선발·라인업 기사가 뜨기 전 내용이 저장되고 **다음 날 정오 잡은 그 경기를 건너뛴다**
 * — 후보 조건이 `aiContents: { none: { type: PRE_INFO_TYPE } }` 라서다. 경기당 한 번뿐이라
 * 영영 안 고쳐진다. ② 베팅 창이 6시간이 아니라 30시간 열린다.
 *
 * ## ⚠️ 이 판정이 경기당 이벤트 하나를 지키는 것은 아니다
 *
 * 판정과 생성 사이가 트랜잭션이 아니다 — 워커도 `findMany` → 경기별 `create` 라 같다.
 * 실제 방어선은 **`pending_event_metadata.metadataHash` UNIQUE** 이고, 제목이
 * `"{원정} vs {홈}"` 이라 같은 경기는 항상 같은 해시가 나온다. 여기를 통과한 뒤 UNIQUE 가
 * 터지는 경우를 부르는 쪽이 반드시 다뤄야 한다(`admin-kbo-games.service.ts`).
 *
 * @param game 판정할 경기
 * @param now 판정 기준 시각. 테스트가 주입한다
 * @returns 만들 수 있으면 `{ creatable: true }`, 아니면 먼저 걸린 사유 하나
 */
export function assessCreation(
  game: AssessableGame,
  now: Date,
): CreationAssessment {
  if (game.status !== SCHEDULED) {
    return { creatable: false, reason: 'NOT_SCHEDULED' };
  }

  // 🔴 `CLOSE_PASSED` 보다 **앞**이다. 내일 경기는 마감 전이라 저 검사를 통과해 버리므로,
  // 뒤에 두면 상한이 아무것도 막지 못한다.
  //
  // **미래 날짜만 본다.** `gameDate !== 오늘` 로 쓰면 어제 경기까지 `TOO_EARLY` 가 되는데,
  // 그건 거짓말이다 — 어제 경기가 막히는 진짜 이유는 마감이 지난 것이고 아래가 답한다.
  if (game.gameDate.getTime() > kstCalendarDate(now).getTime()) {
    return { creatable: false, reason: 'TOO_EARLY' };
  }

  if (game.startsAt.getTime() - EVENT_CLOSE_LEAD_MS <= now.getTime()) {
    return { creatable: false, reason: 'CLOSE_PASSED' };
  }

  if (game.bettingEventId !== null) {
    return { creatable: false, reason: 'EVENT_EXISTS' };
  }

  if (game.pendingMetadata.length > 0) {
    return { creatable: false, reason: 'PENDING_EXISTS' };
  }

  return { creatable: true };
}
