/**
 * 알림 도메인 타입 (S15P21A503-879).
 *
 * ## 이 타입에 문장이 없다
 *
 * 서버가 내려주는 알림 한 줄은 **`type` 과 `targetId` 뿐**이고 완성된 문구가 없다.
 * `-870` 이 표를 만들면서 정한 것이다 — 문장을 저장하면 표현을 고칠 때 이미 쌓인 행이 옛
 * 문구로 남고, 저장 시점의 말투가 영구히 박힌다. **문구·아이콘은 화면이 만든다**
 * (`-880` 알림함 · `-881` 토스트).
 *
 *   GET   /users/{userId}/notifications           내 알림 최신순 + 안 읽음 개수
 *   PATCH /users/{userId}/notifications/{id}/read 하나를 읽음으로
 *
 * ⚠️ **두 경로는 아직 서버에 없다.** `-876`(목록)·`-877`(읽음)이 만들기 전이고, 경로 이름은
 * FE 가 `docs/api_convention.md` 를 근거로 먼저 정했다 (§1 "내 것" 조회는 `/users/{userId}`
 * 하위 · §7 `page`/`size`). 실제 구현과 다르면 고칠 곳은 `api/notificationsApi.ts` 의 경로
 * 문자열뿐이다.
 *
 * id 는 `BIGINT` 라 **문자열**이다. `number` 로 파싱하면 정밀도가 깨진다 (코드 규칙 4).
 */

import type { NotificationType } from '@app/shared'

/**
 * 알림 한 줄.
 *
 * 응답 타입과 도메인 타입을 **짝으로 두지 않았다.** 다섯 칸이 전부 1:1 이라 짝을 두면 매퍼가
 * 항등함수가 되고 파일만 두 배가 된다 (`features/raffle-entries` 와 같은 판단).
 */
export type Notification = {
  /** 알림 줄의 id. `BIGSERIAL` 이라 문자열이고, **내림차순이 곧 최신순**이다. */
  id: string
  /**
   * 알림 종류. 정본은 `@app/shared` 의 `NOTIFICATION_TYPES` 다.
   *
   * 🔴 **값을 FE 에 다시 적지 않는다.** 착수 시점에는 이 목록이 3종이었는데 `-870` 후속
   * 커밋이 `WITHDRAWAL_FAILED`·`NFT_GENERATION_FAILED` 를 더해 5종이 됐다. 베껴 뒀다면
   * 그 자리에서 어긋났을 것이다.
   */
  type: NotificationType
  /**
   * 🔴 **어느 표의 id 인지는 `type` 이 정한다.** 표를 가로지르는 FK 를 걸 수 없어 DB 도
   * 그 대응을 지켜 주지 못한다. 대응표는 `@app/shared` 의 `NOTIFICATION_TYPES` 주석에 있다.
   *
   * 가리키는 행이 지워져도 알림은 남는다 — 화면이 이 값으로 링크를 만들 때 404 를 각오해야
   * 한다.
   */
  targetId: string
  /**
   * 대상의 이름. **어떤 베팅에 대한 알림인지**를 이 값이 말한다 (S15P21A503-881).
   *
   * 🔴 **서버가 아직 주지 않는다.** 응답에 칸이 없으면 `null` 이고 화면은 그 줄을 그리지
   * 않는다 — 문구만 나온다. `-876` 에 요청해 둔 칸이고, 붙는 순간 화면이 저절로 채워진다.
   *
   * 없으면 무엇이 문제인가: 문구가 종류별 **고정 문장**이라 *"참여한 경기가 취소되었습니다"*
   * 가 **어느 경기인지 말하지 못한다.** 세 경기가 취소되면 같은 문장이 세 줄 쌓인다.
   *
   * ⚠️ **제목에 날짜가 들어 있다고 가정하지 않는다.** 목업 제목이 `M/D 원정 vs 홈`
   * (`8/20 롯데 vs 한화`) 꼴이라 그렇게 보이지만 **그건 목업만의 형식**이다. 실제
   * `betting_events.title` 은 관리자가 적는 자유 텍스트(`VarChar(200)`)이고 날짜는
   * `startsAt` 이라는 **별도 칸**이다. 그래서 아래 `targetDate` 를 따로 받는다.
   */
  targetTitle: string | null
  /**
   * 대상의 날짜. 경기면 `startsAt` 이다. ISO 8601.
   *
   * `targetTitle` 과 같은 사정이다 — **서버가 아직 주지 않아** 없으면 `null` 이고 화면이
   * 그 부분을 비운다.
   *
   * ⚠️ **`createdAt` 과 다르다.** 그쪽은 *"알림이 언제 생겼나"*(`3분 전`)이고 이것은
   * *"그 경기가 언제인가"* 다. 두 값이 한 줄에 같이 나오므로 섞이지 않게 형식을 다르게
   * 그린다(경기는 `09.20.(토) 18:30`, 알림은 상대 시각).
   */
  targetDate: string | null
  /**
   * 읽은 시각. **`null` 이 곧 안 읽음**이다.
   *
   * `isRead` 불리언이 아닌 이유는 *"언제 읽었나"* 가 사라져서다. 한 칸이 두 질문에 답한다.
   */
  readAt: string | null
  /** 생성 시각. ISO 8601. 목록은 이 값의 내림차순이다. */
  createdAt: string
}

/** 내 알림 한 쪽. */
export type NotificationsPage = {
  items: Notification[]
  page: number
  size: number
  totalElements: number
  /** `ceil(totalElements / size)`. **0건이면 0 이다.** */
  totalPages: number
  /**
   * 안 읽음 개수. **이 쪽이 아니라 내 알림 전체 기준**이다.
   *
   * 헤더 배지가 쓴다 — 1쪽만 받아도 배지가 맞아야 해서 페이지 정보와 따로 온다
   * (`-876` 이 *"헤더 배지가 쓸 안 읽음 개수를 함께 준다"* 로 적어 둔 값).
   */
  unreadCount: number
}

/** `page` 는 1부터. `size` 기본 20 · 상한 100 (`docs/api_convention.md` §7). */
export type NotificationsQuery = {
  page: number
  size: number
}
