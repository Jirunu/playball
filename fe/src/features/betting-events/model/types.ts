import {
  BETTING_EVENT_STATUSES,
  KBO_GAME_STATUSES,
  type BettingEventStatus,
  type KboGameStatus,
} from '@app/shared'

// 상태값은 @app/shared 가 원본이다. 여기서 다시 적지 않는다 —
// DB 가 VarChar 라 CHECK 제약이 없어서 오타를 막을 곳이 타입뿐이다.
export { BETTING_EVENT_STATUSES, KBO_GAME_STATUSES }
export type { BettingEventStatus, KboGameStatus }

/* ── 카테고리 ── */

// 백엔드가 값 집합을 정한 적이 없다. 스키마는 VarChar(50) 에 CHECK 제약이 없고,
// 공유 패키지에도 상수가 없다. 시드가 쓰는 'KBO' 하나를 그대로 따른다.
// 종목이 늘어나면 상태값처럼 @app/shared 로 올리는 것이 안전하다.
export const EVENT_CATEGORIES = [{ value: 'KBO', label: 'KBO' }] as const

export type EventCategory = (typeof EVENT_CATEGORIES)[number]['value']

/**
 * KBO 10개 구단 (S15P21A503-631). 목록의 팀 선택 드롭다운이 쓴다.
 *
 * 🔴 **`value` 는 축약명이고 그대로 `q`(제목 부분 일치)로 나간다.** 정식명을 보내지 않는
 * 이유가 둘이다 — ① **BE 제목의 팀 이름이 축약명이다.** 생성 워커가 스크래퍼 값을 그대로
 * 써서 `10/2 SSG vs 키움` 이 되므로, 정식명 `SSG 랜더스 vs` 로는 **한 건도 안 걸린다**
 * (S15P21A503-590) ② 축약명은 정식명의 앞부분이라 관리자가 정식명으로 쓴 제목에도
 * 걸린다. **관대한 쪽이 안전하다.**
 *
 * `label` 은 드롭다운에 보이는 글자다. 사용자는 팀을 정식명으로 인식한다.
 *
 * ⚠️ **축약명끼리 부분 문자열 관계가 없어야 한다.** 한 팀을 골랐는데 다른 팀이 딸려오면
 * 조건이 조용히 틀린다. 지금 10개는 겹치지 않는다 — 구단이 바뀌면 다시 확인한다.
 *
 * 목업 씨앗(`adapters/mockEventSeeds.ts` 의 `HOME_VENUES`)에도 10구단이 있지만 **거기서
 * 가져오지 않는다.** 목업 파일이라 연동 후 걷어낼 때 화면이 깨진다.
 *
 * BE 가 팀 전용 파라미터를 주면(`fe/docs/api/betting-events-list-filters.md` §4) 이 상수는
 * 그대로 두고 보내는 칸만 바뀐다.
 */
export const KBO_TEAMS = [
  { value: '한화', label: '한화 이글스' },
  { value: '롯데', label: '롯데 자이언츠' },
  { value: '두산', label: '두산 베어스' },
  { value: 'LG', label: 'LG 트윈스' },
  { value: '삼성', label: '삼성 라이온즈' },
  { value: 'KIA', label: 'KIA 타이거즈' },
  { value: 'SSG', label: 'SSG 랜더스' },
  { value: 'KT', label: 'KT 위즈' },
  { value: 'NC', label: 'NC 다이노스' },
  { value: '키움', label: '키움 히어로즈' },
] as const

/* ── API 요청/응답 ── */

export type CreateBettingEventRequest = {
  title: string
  category: EventCategory
  /** 배열 순서가 온체인 optionIndex 이고 메타데이터 해시에도 들어간다. 순서를 바꾸지 않는다. */
  labels: string[]
  /** 경기 시작 시각. ISO 8601 (+09:00). 생성 후 변경 불가 — 해시에 들어간다. */
  startsAt: string
  /** 참가 마감 시각. ISO 8601 (+09:00). startsAt 보다 앞이다. */
  closesAt: string
  /** 표시 단위 정수 문자열. number 로 다루지 않는다. */
  minBet: string
  maxBet: string
}

/**
 * 생성 응답에 이벤트 번호가 없다.
 *
 * 백엔드가 체인에 트랜잭션만 던지고 결과를 기다리지 않기 때문이다. 기다리면 관리자가
 * 최대 1분씩 멈춰 있게 된다. 목록 반영은 인덱서가 체인을 읽은 뒤에 일어나므로,
 * 화면은 txHash 를 보여주고 반영에 시간이 걸린다는 것을 안내한다.
 */
export type CreateBettingEventResponse = {
  chainId: number
  txHash: string
  nonce: string
}

export type SettleBettingEventRequest = {
  eventId: string
  winningOptionIndex: number
}

export type SettleBettingEventResponse = {
  chainId: number
  txHash: string
  nonce: string
}

export type CancelBettingEventRequest = {
  eventId: string
}

export type CancelBettingEventResponse = {
  chainId: number
  txHash: string
  nonce: string
}

/**
 * 서버가 계산한 `settleable` 로 결과 확정 요청을 허용한다. 시각으로 재계산하지 않는다.
 *
 * 🔴 **`status === 'CLOSED'` 로 판정하면 안 된다** (S15P21A503-806). 릴레이어가 화면 마감
 * (`closesAt` − 여유 구간)에 서버의 저장 `status` 를 먼저 `CLOSED` 로 바꾸는데, 확정 API 의
 * 가드는 `closesAt` 을 본다. 그래서 여유 구간(로컬 15초 · 운영 45초) 동안 **버튼은 떠 있고
 * 누르면 409 `EVENT_NOT_CLOSED`** 인 구간이 있었다.
 *
 * `??` 는 **목업 어댑터 전용 폴백**이다. 목업의 관리자 목록은 공개 파서를 거쳐서
 * (`mockBettingEventsAdapter`) 이 칸이 실리지 않는다. 목업에는 릴레이어가 없어 조기
 * `CLOSED` 자체가 생기지 않으므로 거기서는 예전 규칙이 여전히 맞다. **실서버 응답에서는
 * 폴백이 돌지 않는다** — `adminBettingEventsApi` 의 파서가 이 칸을 필수로 검사한다.
 */
export function canSettleBettingEvent(event: Pick<BettingEvent, 'status' | 'settleable'>): boolean {
  return event.settleable ?? event.status === 'CLOSED'
}

export const SETTLEMENT_BLOCKED_MESSAGE = '마감된 이벤트만 결과를 확정할 수 있습니다.'

/** 서버 status가 OPEN 또는 CLOSED일 때 취소 요청을 허용한다. */
export function canCancelBettingEvent(event: Pick<BettingEvent, 'status'>): boolean {
  return event.status === 'OPEN' || event.status === 'CLOSED'
}

export const CANCELLATION_BLOCKED_MESSAGE = '이미 종료된 이벤트는 취소할 수 없습니다.'

/**
 * 선택지.
 *
 * 식별자가 id 가 아니라 optionIndex 이고 **0부터** 시작한다. 체인에 기록되는 값이 이것이라
 * 베팅 API 가 이 번호로 선택지를 가리킨다. 1부터로 잘못 알면 한 칸씩 밀린 곳에 베팅된다.
 */
export type BettingEventOption = {
  optionIndex: number
  label: string
  /**
   * **현재 온체인 풀 기준** 배당률. 원금을 포함하고 `10000` 이 1.00배다.
   *
   * 🔴 목록 응답에도 온다(`betting-events-page.response.dto.ts`). 예전에는 파서가 이 값을
   * 버렸다 — 목록 카드가 배당을 못 보여준 이유가 그것이었다(S15P21A503-528).
   *
   * ⚠️ `'0'` 은 0배가 아니라 **센티널**이다. 아무도 걸지 않았거나 체인을 못 읽었다는 뜻이고,
   * 정상값의 하한이 `9500`(수수료 5% 만 빠진 독차지)이라 겹치지 않는다.
   */
  oddsBp: string
  /**
   * 전체 풀에서 이 선택지가 차지하는 비율. `10000` 이 100% 다.
   *
   * **목록·상세 양쪽에 온다** — BE 목록 DTO(`BettingEventOptionDto`)에 필수로 들어와 있다
   * (S15P21A503-553). 그런데도 optional 로 두는 이유는, 이 비율 하나가 어긋나게 왔다고
   * 목록 전체를 `TypeError` 로 죽이는 것이 과하기 때문이다 — 없으면 비율 바를 안 그릴 뿐이다.
   * 상세에서는 `BettingEventDetailOption` 이 필수로 좁힌다.
   *
   * `oddsBp` 에서 역산하지 않는다. 수수료율을 프론트에 박아야 하고, 무엇보다 두 값의
   * 출처가 다르다 — `poolShareBp` 는 DB 집계이고 `oddsBp` 는 체인이 센 풀이다.
   */
  poolShareBp?: number
}

/**
 * 이벤트에 연결된 KBO 경기 (S15P21A503-492 · -580).
 *
 * ## 이 값이 AI 영역의 스위치다
 *
 * | `game` | 뜻 | 화면 |
 * |---|---|---|
 * | 객체 | 일정 수집이 만든 자동 생성 이벤트다 | AI 영역을 그린다 |
 * | `null` | **관리자가 손으로 만든 이벤트다** | AI 영역을 아예 그리지 않는다 |
 *
 * 🔴 **`null` 과 `PREGAME_BRIEF_NOT_READY` 는 다른 상태다.** 후자는 *경기는 있는데 사전
 * 정보가 아직 안 만들어졌다* 라서 기다리면 생기지만, `null` 은 붙일 경기 자체가 없어
 * **영원히 생기지 않는다.** 둘을 뭉개 "준비 중" 으로 보여 주면 사용자가 오지 않을 것을
 * 기다린다.
 *
 * `null` 인데도 영역을 그리면 AI API 를 불러 404 를 받는데, 그중 대부분은 로그인 API 라
 * 비로그인 방문자에게는 401 → 세션 정리까지 간다.
 *
 * **이 칸 자체는 공개다.** AI 산출물이 아니라 공개된 KBO 일정 정보라 비로그인 응답에도
 * 실린다 — 그래야 화면이 *"AI 영역이 있는 경기인데 로그인이 필요하다"* 를 그릴 수 있다.
 */
export type BettingEventGame = {
  /** `kbo_games.id`. BigInt 라 **문자열**이다. 사전 정보 응답의 `gameId` 와 같은 값이다. */
  id: string
  /**
   * KST 달력 날짜(`YYYY-MM-DD`). **시각이 아니다** — 같은 경기를 두 줄로 만들지 않기 위한
   * 중복 방지 키라, 우천으로 `startsAt` 이 밀려도 이 값은 안 변한다.
   */
  gameDate: string
  /**
   * 실제 경기 시작 시각 (ISO 8601 **UTC**).
   *
   * 이벤트의 `startsAt` 과 같은 시각이라고 가정하지 않는다 — 이벤트 쪽은 생성 후 변경
   * 불가(해시에 들어간다)이고 이 값은 순연되면 바뀐다.
   */
  startsAt: string
  /** 원정 팀. **축약 팀명**(`'한화'`)이고 스크래퍼 값 그대로다 — 서버가 형식을 바꾸지 않는다. */
  awayTeam: string
  /** 홈 팀. `awayTeam` 과 같은 규칙이다. */
  homeTeam: string
  /**
   * 경기 진행 상태.
   *
   * ⚠️ **이벤트의 `status` 와 다른 축이다.** 둘을 합쳐 읽지 않는다 — *취소된 경기에 아직
   * `OPEN` 인 이벤트가 붙어 있는* 조합이 실제로 성립한다.
   *
   * 🔴 **"진행 중" 이 없다.** 값은 `SCHEDULED`·`FINISHED`·`CANCELLED` 셋뿐이라
   * (`packages/shared/src/statuses.ts`) 이 값만으로 *"지금 경기 중"* 을 알 수 없다.
   * 실시간 중계(S15P21A503-581)는 여기서 판정할 수 없고 다른 근거가 필요하다.
   */
  status: KboGameStatus
  /**
   * 경기가 열리는 구장. **팀명과 달리 정식명이다** — `'대전'` 이 아니라 `'한화생명 볼파크'`.
   *
   * **`null` 은 "아직 모른다" 이지 "미정" 이 아니다.** 수집 잡이 이 칸을 채우기 전에 만들어진
   * 경기 행이 그렇고 과거분 소급은 하지 않는다. 경기가 구장 없이 열린다는 뜻이 아니므로
   * 화면에 "미정" 으로 쓰지 않는다.
   */
  stadium: string | null
}

/**
 * 이벤트 한 건.
 *
 * ID 와 금액은 **문자열**이다. 체인 값이 자바스크립트 number 범위를 넘어 백엔드가 전부
 * 문자열로 내보낸다. Number() 로 바꾸면 조용히 값이 틀어진다.
 *
 * 시각이 세 개다.
 *
 *   이벤트 생성 ─── displayClosesAt ─── closesAt ─── startsAt
 *                    (화면 마감)      (온체인 마감)   (경기 시작)
 *
 * 참가는 만들어지는 순간부터 가능하다 — "참가 시작 시각" 이라는 값은 없다.
 * 경기 시작은 마감보다 뒤다.
 */
export type BettingEvent = {
  id: string
  title: string
  description: string | null
  /**
   * 연결된 KBO 경기. `null` 이면 관리자가 손으로 만든 이벤트다 — {@link BettingEventGame}.
   *
   * **목록·상세 응답 양쪽에 온다.** 관리자 목록 응답에만 없어서 그쪽 파서는 항상 `null` 을
   * 싣는다 (관리자 화면에는 AI 영역이 없다).
   */
  game: BettingEventGame | null
  category: string
  options: BettingEventOption[]
  status: BettingEventStatus
  /**
   * 체인이 확정한 승리 선택지 번호 (S15P21A503-823 에서 서버가 주기 시작했다).
   * `options[].optionIndex` 와 같은 축이다.
   *
   * | 값 | 뜻 |
   * |---|---|
   * | `null` | **정산되지 않았다** — 정산 전(`OPEN`·`CLOSED`)이거나 취소(`CANCELLED`) |
   * | `0`·`1` | 그 번호의 선택지가 이겼다. 값이 있으면 `status` 는 `SETTLED` 다 |
   * | `NO_WINNER_OPTION_INDEX` | **무승부.** 결과는 나왔고 적중자가 없다 |
   *
   * 🔴 **`null` 과 무승부를 같게 다루지 않는다.** 앞은 *"아직 결과가 없다"*, 뒤는 *"결과가
   * 나왔고 아무도 못 맞혔다"* 다. 서버는 무승부에 `null` 을 주지 않는다 — 인덱서가 온체인
   * 예약 번호를 번역 없이 저장하고 응답도 그 값을 그대로 싣는다
   * (`packages/shared/src/settlement.ts`).
   *
   * 🔴 **화면 판정을 여기서 하지 않는다.** `features/betting-events/lib/settlementResult.ts`
   * 한 곳에서만 한다 — 카드와 상세가 각자 판정하면 같은 경기가 두 화면에서 갈린다.
   *
   * 선택 필드인 이유는 `participantCount` 와 같다 — 관리자 목록 응답에는 이 칸이 없고,
   * 이 칸 하나가 어긋나게 왔다고 목록 전체를 죽이지 않는다.
   */
  winningOptionIndex?: number | null
  /** 경기 시작 시각. 마감보다 뒤다. */
  startsAt: string
  /** 온체인 마감. 컨트랙트가 이 시각으로 판단한다. */
  closesAt: string
  /**
   * 화면에 보여줄 마감. closesAt 보다 앞이다.
   *
   * 막판 베팅이 체인에서 거절되는 것을 막는 여유 구간이며 계산은 백엔드가 한다.
   * 프론트에 "마감 N초 전" 같은 상수를 두지 않는다 — 로컬 15초 / 테스트넷 60초로
   * 환경마다 다르고, 프론트가 자기 값을 가지면 환경이 바뀔 때 조용히 어긋난다.
   */
  displayClosesAt: string
  minBet: string
  maxBet: string
  createdAt: string
  /**
   * 이 경기에 참여한 사람 수.
   *
   * **서버가 필수로 보낸다** (S15P21A503-553). 그런데도 optional 로 두는 이유는
   * `poolShareBp` 와 같다 — 이 칸 하나가 어긋나게 왔다고 목록 전체를 죽이지 않는다.
   *
   * **확정(`CONFIRMED`) 베팅만 센다.** 접수(`QUEUED`)를 섞으면 "참여 1명인데 풀 0" 인
   * 카드가 생겨 같은 화면의 배당과 어긋난다.
   *
   * ⚠️ **`pool` 로 대신할 수 없다.** 금액과 사람 수는 다른 값이다 — 한 사람이 큰돈을 걸면
   * 풀은 크고 인원은 하나다.
   */
  participantCount?: number
  /**
   * 이 이벤트에 달린 댓글 수 (S15P21A503-809 에서 서버가 주기 시작했다).
   *
   * 🔴 **바로 위 `participantCount` 와 세는 대상이 다르다.** 이쪽은 **사람 수가 아니라 글
   * 수**다 — 한 사람이 열 번 쓰면 `10` 이다.
   *
   * **지워진 댓글은 빼고 센다**(`deletedAt IS NULL`). `GET .../comments` 의 `totalCount` 와
   * 같은 기준이고 같은 값이다.
   *
   * ⚠️ **댓글 목록 `items` 의 길이와는 다르다.** 그쪽은 지워진 댓글도 묘비로 싣는다
   * (S15P21A503-743). 둘이 다른 것이 정상이다.
   *
   * 서버는 `0` 을 주지 `null` 을 주지 않는다. 여기서 optional 인 것은 **이 칸이 없던 시절의
   * 응답**과 관리자 목록 때문이다 — 그쪽 응답에는 이 칸이 없다.
   */
  commentCount?: number
  /**
   * 조회자가 이 이벤트에 이미 걸었는지 (S15P21A503-554 에서 서버가 주기 시작했다).
   *
   * | 값 | 뜻 |
   * |---|---|
   * | `true` | 걸었다. **접수(`QUEUED`)도 포함** — 체인에 없어도 포인트는 나갔다 |
   * | `false` | 안 걸었다. **거절(`REJECTED`)도 여기** — 그 행은 재사용되어 다시 걸 수 있다 |
   * | `null` | **비로그인.** `false` 와 다르다 |
   *
   * 🔴 **`null` 을 `false` 와 같게 다루지 않는다.** 뭉개면 비로그인 방문자의 카드를 전부
   * "안 걸었음" 으로 칠하는데, 그것은 서버가 알지 못하는 사실이다.
   *
   * 이 값이 답하는 질문은 "베팅이 몇 단계까지 갔나" 가 아니라 **"지금 또 걸 수 있나"** 다.
   * 단계가 궁금한 사용자는 `/my-bets` 를 본다.
   *
   * 선택 필드인 이유: 이 칸이 없던 시절의 응답이 와도 목록이 죽지 않아야 한다.
   */
  myBetPlaced?: boolean | null
  /**
   * 지금 결과 확정 요청을 보내면 서버의 마감 가드를 통과하는가 (S15P21A503-806).
   *
   * **관리자 목록 응답에만 있다.** 공개 목록·상세에는 없어서 선택 필드다 — 그쪽은 이
   * 질문을 하지 않는다(다음 동작이 베팅이지 확정이 아니다).
   *
   * ⚠️ **`status` 로 대신할 수 없다.** 여유 구간에는 `status: 'CLOSED'` 인데
   * `settleable: false` 다 — 모순이 아니라 *"베팅은 닫혔고 확정은 아직"* 이다.
   * 판정 근거는 {@link canSettleBettingEvent} 에 있다.
   */
  settleable?: boolean
}

/**
 * 배당률을 낼 수 없을 때 `oddsBp` 에 실려 오는 센티널. **오류가 아니라 "아직 배당 없음"** 이다.
 *
 * 배당률은 `netPool ÷ 그 선택지에 걸린 돈` 이라 아무도 걸지 않은 선택지에서는 분모가 0 이 된다.
 * 정상값의 하한이 `9500`(수수료 5% 만 빠진 독차지) 이라 `'0'` 과 겹치지 않는다.
 * 값을 바꾸지 않는다 — 백엔드가 정하고 스펙 테스트가 값 자체를 단언한다.
 */
export const ODDS_UNAVAILABLE = '0'

/**
 * 상세 응답의 선택지. 목록의 선택지에 풀 3종이 더 붙는다.
 *
 * ⚠️ `oddsBp` 는 **"내가 받을 배율" 이 아니다.** 현재 풀 기준이라, 내가 걸면 그 금액이 풀에
 * 들어가 배당이 내려간다. 뜻은 "지금 판이 어떻게 갈렸나" 다. 금액별 예상 수령액은 별도
 * 견적 API(S15P21A503-319)가 낸다.
 */
export type BettingEventDetailOption = BettingEventOption & {
  /** 그 선택지에 걸린 총액. 정수 문자열. 상세에만 온다. */
  pool: string
  /** 상세에서는 **반드시** 온다. 목록에서는 optional 이다(`BettingEventOption`). */
  poolShareBp: number
}

/** 이벤트 상세. 목록 항목에 선택지별 풀과 전체 풀이 더 붙는다. */
export type BettingEventDetail = Omit<BettingEvent, 'options'> & {
  options: BettingEventDetailOption[]
  /** 이벤트에 걸린 전체 금액. 정수 문자열. */
  totalPool: string
}

/**
 * 목록 정렬 키 (S15P21A503-584).
 *
 * **원본은 BE 의 `list-betting-events.query.dto.ts` 의 `EVENT_SORTS` 다.** 상태값과 달리
 * `@app/shared` 에 없어서 여기 다시 적는다 — 값이 갈라지면 `@IsIn` 이 400 을 낸다.
 *
 * `closesAt` 은 단순 마감 오름차순이 아니다. **참여 가능한 것이 먼저**(마감 임박순) 오고
 * 그다음 나머지가 마감 내림차순으로 붙는다. 오름차순 한 줄이면 가장 오래전에 끝난 경기가
 * 맨 위로 온다.
 */
export type EventSort = 'closesAt' | 'createdAt'

/**
 * 내 참여 여부 필터 (S15P21A503-638).
 *
 * **원본은 BE 의 `list-betting-events.query.dto.ts` 의 `MINE_FILTERS` 다.** `EventSort` 와
 * 같은 사정으로 `@app/shared` 에 없어서 여기 다시 적는다 — 값이 갈라지면 `@IsIn` 이 400 을
 * 낸다.
 *
 * 🔴 **판정은 서버가 한다.** `placed` 는 접수(`QUEUED`)·확정(`CONFIRMED`) 베팅이 있는 것이고,
 * 이는 카드의 `myBetPlaced` **와 같은 상수**(BE `PLACED_BET_STATUSES`)다. 화면이 같은 판정을
 * 다시 계산하면 두 기준이 갈라지는 날 *"참여 완료 도장이 찍힌 카드가 '안 한 경기' 에 뜨는"*
 * 화면이 된다.
 *
 * ⚠️ **비로그인 요청에 실으면 400** 이다(`VALIDATION_FAILED`). 401 이 아니다 — 인증 실패가
 * 아니라 입력 오류이기 때문이다. 세션이 없으면 이 조건을 만들지 않아야 한다.
 */
export const MINE_FILTERS = ['placed', 'unplaced'] as const
export type MineFilter = (typeof MINE_FILTERS)[number]

/**
 * 목록 조회 조건. `page`·`size` 를 뺀 나머지는 전부 선택이고 **서로 AND 로 묶인다.**
 *
 * 🔴 **값이 없으면 키 자체를 빼야 한다.** BE 의 `ValidationPipe` 가 `forbidNonWhitelisted`
 * 라 빈 문자열도 검증을 타는데, `from=` 은 `@Matches` 에 걸려 400 이고 `q=` 는 통과해서
 * "빈 문자열로 검색" 이 된다. 사용자가 조건을 지운 것뿐인데 오류가 날 일이 아니다.
 */
export type BettingEventListQuery = {
  page: number
  size: number
  status?: BettingEventStatus
  /** 제목 부분 일치. 대소문자를 가리지 않는다. BE 상한 200자. */
  q?: string
  /** 경기 시작일(`startsAt`) 하한. **`YYYY-MM-DD` KST 달력 날짜**이고 그날을 포함한다. */
  from?: string
  /** 경기 시작일(`startsAt`) 상한. 같은 형식이고 그날을 포함한다. */
  to?: string
  /**
   * 생략하면 **경로마다 기본값이 다르다** — 공개 목록은 `closesAt`, 관리자 목록은
   * `createdAt` 이다. 공개 목록의 기본 진입은 그래서 이 값을 싣지 않는다.
   */
  sort?: EventSort
  /**
   * 조회자 본인의 참여 여부. **세션이 있을 때만 실을 수 있다** — 비로그인이면 400 이다.
   * 자세한 사정은 {@link MINE_FILTERS}.
   */
  mine?: MineFilter
  /**
   * 경기가 열리는 구장 (S15P21A503-645). **자유 문자열이고 BE 상한은 50자다.**
   *
   * 🔴 **`q` 와 다른 칸이다.** `q` 는 `title` 만 보고 구장은 `kbo_games.stadium` 조인이라, 같은
   * 값을 양쪽에 보내면 AND 로 묶여 0건이 된다.
   *
   * 매칭은 **토큰 AND** — 입력을 공백으로 쪼개 조각을 전부 포함하는 구장만 남는다. 그래서
   * `잠실 야구장` 도 `잠실야구장` 에 걸리고 순서도 안 가린다(`야구장 잠실`). 반대 방향은 안
   * 된다 — 저장값의 공백을 빼고 붙여 친 `한화생명볼파크` 는 0건이다.
   *
   * ⚠️ **지역명은 축약명이 정식명에 남아 있는 경우에만 걸린다.** `대전` 과 `문학` 은 BE 가
   * 별칭으로 되살렸지만(`한화생명 볼파크` · `인천SSG랜더스필드`) **`부산` 은 0건이다** —
   * 저장값이 `사직야구장` 이라 `사직` 으로 쳐야 한다.
   *
   * ⚠️ **두 가지가 결과에서 빠진다.** 구장이 비어 있는 과거 경기와, 연결된 경기가 아예 없는
   * 이벤트(관리자 수동 생성분) 전부. "틀린 결과" 가 아니라 "덜 나오는 결과" 다.
   */
  stadium?: string
}

/**
 * 목록 응답.
 *
 * 봉투 { success, data } 는 인터셉터가 전역으로 씌우므로 페이지 정보를 meta 로 형제에
 * 두지 않는다. data 안에 들어온다. page 는 1부터, size 기본 20 · 최대 100.
 */
export type BettingEventPage = {
  items: BettingEvent[]
  page: number
  size: number
  totalElements: number
  totalPages: number
}

/**
 * 짝 없이 남은 대기 줄 한 건.
 *
 * 생성은 체인 트랜잭션이라 목록 반영이 즉시가 아니다. 반영이 계속 안 되면 그것은 실패
 * 신호인데, 인덱서가 이상 상황에 예외를 던지지 않아서(던지면 이벤트 하나가 인덱서 전체를
 * 세운다) 서버 로그의 warn 한 줄로만 남는다. 트랜잭션 실패 · 해시 불일치 · 선택지 개수
 * 불일치 · 인덱서 정지가 전부 "대기 줄이 짝 없이 남는다" 로 드러나고, 이 타입이 그것이다.
 *
 * category 를 담지 않는다. 서버는 보내지만 화면에 쓰지 않는다 — 종목이 KBO 하나뿐이라
 * 정보량이 없고, 쓰지 않는 필드를 검증하면 서버가 그 필드를 빼는 날 화면이 안 뜬다.
 */
export type StalePendingEvent = {
  /** 대기 줄의 결합 키이자 온체인 커밋 해시. 목록의 이벤트와 대조할 수 있는 유일한 값. */
  metadataHash: string
  title: string
  /** 경기 시작 시각. */
  startsAt: string
  /** 대기 줄이 만들어진 시각. 경과 시간을 이 값으로 잰다. */
  createdAt: string
  /**
   * 전송한 체인. 해시만으로는 어디에 물어봐야 할지 모른다.
   *
   * null 을 생략하지 않는다 — "기록되지 않음" 과 "필드가 없음" 이 화면에서 다르게 보여야 한다.
   */
  chainId: number | null
  /**
   * 생성 트랜잭션 해시. 이 값으로 체인에 직접 물어 왜 안 붙었는지를 가른다.
   *
   * null 일 수 있다. 대기 줄이 전송보다 먼저 들어가므로 그 사이에 서버가 죽었거나, 전송이
   * 실패해 해시를 받지 못한 경우다. 그때는 체인에 물어볼 대상 자체가 없다.
   */
  txHash: string | null
}

/**
 * 화면 입력 원본값. 요청 바디와 모양이 다르다.
 *
 * teamA·teamB 는 선택지를 자동으로 채우기 위한 입력 편의 기능이라 서버로 보내지 않는다.
 * 백엔드에 그런 컬럼이 없고, 정의되지 않은 필드를 보내면 400 으로 거절된다.
 * 매퍼(toCreateRequest)에서 떨어져 나간다.
 */
export type BettingEventForm = {
  title: string
  category: EventCategory
  /** 서버로 보내지 않는다. */
  teamA: string
  /** 서버로 보내지 않는다. */
  teamB: string
  /** 선택지 2개. 순서가 온체인 optionIndex 다. */
  labels: [string, string]
  /** <input type="date"> 원본 값 */
  startsAtDate: string
  /** <input type="time"> 원본 값 */
  startsAtTime: string
  closesAtDate: string
  closesAtTime: string
  minBet: string
  maxBet: string
}
