// 실시간 중계. 계약 정본은 `be/.../betting-event-relay.controller.ts` 의 `@ApiOperation` 과
// `dto/betting-event-relay.response.dto.ts` 다 (S15P21A503-581).
//
// **S15P21A503-774 에서 "2 차" 를 올렸다.** 전에는 응답의 30여 개 필드 중 일부만 적어 두고
// *"2 차로 올릴 때 그 필드만 여기 더하면 된다"* 고 남겼는데, 그 작업이 이것이다.
//
// 지금도 **일부러 안 적는 것**이 남아 있다.
//
// | 안 적는 것 | 이유 |
// |---|---|
// | `winRate` | 🔴 **승리 확률.** 아래 `GameRelay` 주석 참고 — 요구사항이다 |
// | `homeTeamEmblemUrl` · `awayTeamEmblemUrl` | 로컬 파일(`teamLogoOf`)을 쓴다. 외부 URL 로 바꾸면 로딩 실패·CORS 가 화면에 들어온다 |
// | `gameDateTime` | **오프셋이 없는 원본 문자열**이라 정확한 시각이 아니다. 이벤트 상세의 `startsAt`(ISO UTC)이 이미 그 값을 준다 |
// | `gameId` | 화면이 이벤트 id 로만 움직인다 |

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

/* ─────────────────────────────────────────────────────────────────────────────
   S15P21A503-774 — 2 차로 올린 필드들
   ───────────────────────────────────────────────────────────────────────────── */

/**
 * 현재 타자 기록. **경기 전·이닝 교대 중에는 통째로 `null`** 이다.
 *
 * 🔴 **`seasonAvg` 는 `".312"` 다** — 앞의 `0` 을 뗀 야구 관례 표기. 숫자로 바꾸면 표기가
 * 달라지고, `0.312` 로 되돌리는 것도 우리가 정한 표기가 된다. 문자열 그대로 쓴다.
 */
export type RelayBatterStats = {
  name: string
  /** 네이버 선수 코드. 타순표에서 **현재 타자를 짚는 데** 쓴다. */
  pcode: string
  seasonAvg: string | null
  /**
   * 오늘 성적 한 줄 (`"3타수 1안타 1타점"`).
   *
   * 🔴 **파싱하지 않는다.** BE 가 **값이 있는 항목만 이어 붙인다** — 타수는 `0` 도 적지만
   * 안타·홈런·타점·볼넷·삼진은 `0` 이면 빠진다. 규칙이 항목마다 달라 쪼갤 기준이 없다.
   */
  todayLine: string | null
}

/** 현재 투수 기록. **경기 전·이닝 교대 중에는 통째로 `null`** 이다. */
export type RelayPitcherStats = {
  name: string
  pcode: string
  seasonEra: string | null
  /** `"6이닝 2실점 7삼진"`. {@link RelayBatterStats.todayLine} 과 같은 이유로 파싱하지 않는다. */
  todayLine: string | null
}

/**
 * 한 이닝(초/말)의 중계 묶음.
 *
 * 🔴 **`texts` 는 실제로 일어난 순서다 — 오래된 것이 먼저다.** `recentPlays` 가 최신순인
 * 것과 **방향이 반대**다. 한 화면에 둘 다 있으므로 라벨을 섞어 쓰면 거짓말이 된다.
 */
export type RelayInningPlay = {
  inning: number
  topBottom: 'top' | 'bottom'
  texts: string[]
}

/**
 * 현재 타석의 투구 하나.
 *
 * 🔴 **`result` 코드의 뜻을 화면이 정하지 않는다.** BE DTO 주석은 `S` 를 *스트라이크*,
 * `T` 를 *헛스윙*이라 하고 프로토타입은 `S` 를 *헛스윙*, `T` 를 *루킹*이라 한다 —
 * **둘이 어긋나서 어느 쪽을 골라도 지어내는 것이 된다.** 글자는 `resultText` 를 그대로
 * 쓰고, `result` 는 **색 구분에만** 쓴다 (`lib/strikeZone.ts`).
 */
export type RelayPitch = {
  /** 타석 내 투구 번호 (1부터). */
  num: number
  /** 결과 코드. 위 주석대로 **글자로 옮기지 않는다.** */
  result: string
  /** 결과 문구. **앞의 `N구` 는 이미 떼어져 있다** — 번호는 `num` 이 갖는다. */
  resultText: string
  stuff: string | null
  speedKmh: number | null
  /**
   * 플레이트 통과 수평 위치 (ft).
   *
   * ⚠️ **PTS(투구 추적)를 주지 않는 구장·경기가 있어 자주 `null` 이다.** 그 투구도 목록에는
   * 남긴다 — 빼면 투구 수가 카운트와 안 맞는다.
   */
  x: number | null
  /** 플레이트 통과 높이 (ft). PTS 운동학 계산값이라 비물리적인 해가 나오면 `null`. */
  z: number | null
  /** 스트라이크존 상단 (ft). PTS 가 없으면 **기본값이 들어와서 `null` 이 아니다.** */
  topSz: number
  bottomSz: number
  stance: string | null
}

/** 타순표 한 칸. */
export type RelayLineupSlot = {
  batOrder: number
  /** 포지션 **첫 글자**(`"중"`). 알 수 없으면 `"-"`. */
  pos: string
  name: string
  pcode: string
  /**
   * 오늘 타율 (`".333"`).
   *
   * ⚠️ **타석에 서기 전에는 `null` 이다** — `0.000` 을 성적으로 읽히지 않게 BE 가 비운다.
   * 화면이 `0` 으로 채우면 그 배려가 무너진다.
   */
  todayAvg: string | null
  /** 오늘 `안타-타수` (`"1-3"`). */
  hitAb: string | null
}

/** 양 팀 타순표. **라인업 발표 전에는 이 객체 자체가 `null`** 이다. */
export type RelayLineups = {
  home: RelayLineupSlot[]
  away: RelayLineupSlot[]
}

/** 팀 기록 요약 — 득점·안타·실책·볼넷. **경기 전에는 `null`** 이다. */
export type RelayRheb = {
  r: number
  h: number
  e: number
  b: number
}

/** 승패. **경기가 끝나야 채워진다.** 예측이 아니라 결과다. */
export type RelayWinner = 'HOME' | 'AWAY' | 'DRAW'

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
  /**
   * 최근 중계 텍스트. **최신순 · 최대 30줄.** 경기 전에는 빈 배열이다.
   *
   * ⚠️ **`inningPlays` 와 같은 문장이다.** `-774` 에서 화면은 이것을 **맨 위 3줄만** 쓰고
   * 전체는 `inningPlays`(이닝별)로 보여준다 — 30줄을 양쪽에 그리면 같은 내용이 두 번 뜬다.
   */
  recentPlays: string[]
  /** 구장. **단건 보강 조회가 실패하면 `null`** 이지 "미정" 이 아니다. */
  stadium: string | null
  weather: string | null
  broadChannel: string | null

  /* ── S15P21A503-774 ── */

  batterStats: RelayBatterStats | null
  pitcherStats: RelayPitcherStats | null
  /** 현재 타자의 선수 코드. 타순표에서 그 줄을 짚는 데 쓴다. */
  currentBatterPcode: string | null
  /** 이닝별 중계. 경기 전에는 빈 배열이다. */
  inningPlays: RelayInningPlay[]
  /** 현재 타석의 투구들. **투구 번호 오름차순.** 타석이 바뀌면 비워진다. */
  currentAtBatPitches: RelayPitch[]
  lineups: RelayLineups | null
  homeRheb: RelayRheb | null
  awayRheb: RelayRheb | null
  homeStarter: string | null
  awayStarter: string | null
  winPitcher: string | null
  losePitcher: string | null
  winner: RelayWinner | null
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
