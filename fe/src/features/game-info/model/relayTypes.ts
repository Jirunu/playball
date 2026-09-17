// 실시간 중계. 계약 정본은 `be/.../betting-event-relay.controller.ts` 의 `@ApiOperation` 과
// `dto/betting-event-relay.response.dto.ts` 다 (S15P21A503-581).
//
// 🔴 **응답의 30여 개 필드 중 화면이 쓰는 것만 여기 적는다.**
//
// 안 적은 것: `winRate` · `currentAtBatPitches`(투구 좌표) · `lineups`(타순표) ·
// `inningPlays` · `batterStats` · `pitcherStats` · 엠블럼 · RHEB · 선발·승패투수 · `gameId` ·
// `gameDateTime`.
//
// 쓰지 않는 값을 타입에 담으면 파서가 검증할 것이 늘고, 무엇이 화면에 실제로 쓰이는지가
// 흐려진다. 2 차로 올릴 때 그 필드만 여기 더하면 된다 — 데이터는 이미 오고 있다.
//
// 🔴 **`winRate` 는 "아직 안 그린다" 가 아니라 "타입에 두지 않는다" 다.** 아래 참고.

/**
 * 네이버가 주는 **경기** 상태.
 *
 * 🔴 **저장소 안에 `status` 가 셋 있고 서로 다른 축이다.** 섞어 읽으면 안 된다.
 *
 * | 어디 | 값 |
 * |---|---|
 * | `BettingEvent.status` | `OPEN` `CLOSED` `SETTLED` `CANCELLED` |
 * | `BettingEventGame.status` | `SCHEDULED` `FINISHED` `CANCELLED` |
 * | **이것** | `READY` `BEFORE` `STARTED` `RESULT` `CANCEL` `SUSPENDED` |
 *
 * 가운데 것에는 *"진행 중"* 이 없어서 *"지금 경기 중인가"* 를 알 수 없다. 이 값만이 그것을
 * 말해 주며, **폴링 주기를 정하는 유일한 근거**다 (`lib/relayPolling.ts`).
 */
export type RelayGameStatus = 'READY' | 'BEFORE' | 'STARTED' | 'RESULT' | 'CANCEL' | 'SUSPENDED'

/** 주자 상황. */
export type RelayBases = {
  first: boolean
  second: boolean
  third: boolean
}

/**
 * 이닝별 득점.
 *
 * **양 팀의 칸 수가 같고 아직 치르지 않은 이닝은 `-`** 다. 경기 전에는 양쪽 다 빈 배열이다.
 */
export type RelayInningLine = {
  home: string[]
  away: string[]
}

/**
 * 실시간 중계 한 장.
 *
 * 🔴 **`winRate` 를 담지 않는다.**
 *
 * 응답에는 `winRate: { home: number; away: number } | null`(0~100 승리 확률)이 실려 온다.
 * 네이버가 계산한 값이고 우리가 만든 것이 아니지만, **화면에 띄우는 순간 이 서비스가 승패
 * 확률을 제시하는 것**이 된다. `ai/CLAUDE.md` 가 *"승패 예측·확률 단정·추천 표현을 절대
 * 생성하지 않는다"* 를 절대 원칙으로 두고 있고, 값의 출처가 어디든 사용자가 보는 화면에서는
 * 구분되지 않는다.
 *
 * *그리지 않는다* 가 아니라 **타입에 없다.** 파서가 읽지 않으므로 값이 애초에 앱 안으로
 * 들어오지 않고, 나중에 누가 "이미 받아 온 값이니 붙이자" 고 할 여지도 남지 않는다.
 * 되살리려면 이 주석을 지우는 결정을 먼저 해야 한다.
 *
 * ⚠️ 사전 정보(`PregameTeamBrief`)에도 `winRate` 가 있는데 그건 **승률 문자열**(`"0.533"`)
 * 이라 뜻이 다르다. 한 자리에서 다루지 않는다.
 */
export type GameRelay = {
  status: RelayGameStatus
  /** 서버가 네이버에서 값을 받아온 시각(ISO UTC). 화면이 "언제 기준" 으로 쓴다. */
  fetchedAt: string
  /**
   * 축약 팀명(`"LG"`). **이벤트 제목·선택지 라벨과 같은 형식이다** (S15P21A503-685).
   *
   * 세 값이 전부 `kbo_games` 의 팀 칸에서 나온다 — 스크래퍼가 KBO 에서 긁은 축약명이고,
   * 생성 워커가 제목(`10/2 SSG vs 키움`)과 라벨(`['SSG', '키움']`)을 거기서 만든다.
   * 저장소 규칙도 같은 방향이다 (`docs/adr/0013-team-name-notation.md` — 기능은 축약명,
   * 정식명은 표시에만).
   *
   * ⚠️ 전에 이 주석은 *"이벤트 제목·선택지 라벨의 정식명과 형식이 다르다"* 였다. 틀렸을 뿐
   * 아니라 **맞춰 볼 수 없다는 뜻으로 읽혀서** 더 나빴다 — 같은 문자열이라 그냥 비교된다.
   */
  awayTeamName: string
  homeTeamName: string
  awayScore: number
  homeScore: number
  /** 현재 이닝. **경기 전에는 `1`** 이다. */
  inning: number
  /** 초 / 말. **경기 전에는 `top`** 이다. */
  topBottom: 'top' | 'bottom'
  ball: number
  strike: number
  out: number
  bases: RelayBases
  inningLine: RelayInningLine
  /** 최근 중계 텍스트. **최신순 · 최대 30줄.** 경기 전에는 빈 배열이다. */
  recentPlays: string[]
  /** 구장. **단건 보강 조회가 실패하면 `null`** 이지 "미정" 이 아니다. */
  stadium: string | null
  weather: string | null
  broadChannel: string | null
}

/**
 * 중계를 줄 수 없는 경우 (404 `RELAY_NOT_AVAILABLE`).
 *
 * 이벤트에 경기가 연결돼 있지 않거나 네이버 일정에서 그 경기를 찾지 못했다는 뜻이다.
 * **상세 화면은 그대로 두고 중계 영역만 접는다** (컨트롤러 주석).
 *
 * 이벤트 자체가 없는 404(`NOT_FOUND`)와 구분한다 — 그쪽은 상세 화면 전체의 문제다.
 */
export const RELAY_NOT_AVAILABLE = 'RELAY_NOT_AVAILABLE'
