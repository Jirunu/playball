/**
 * @file KboRelayPort
 * @description KBO 실시간 중계 조회 포트. 네이버 스포츠에서 한 경기의 중계를 받아
 * 정규화한 스냅샷으로 돌려주는 계약과 실패 예외를 정의한다.
 *
 * 타입은 프로토타입 `ai/kbo-web-prototype/lib/kbo/types.ts` 의 `NormalizedGame` 을 그대로
 * 옮긴 것이다 — **필드를 줄이지 않는다** (`INTEGRATION.md` §3).
 * 다른 것은 `fetchedAt` 하나뿐이고, 여기서는 `Date` 이며 DTO 가 ISO 8601 UTC 로 바꾼다.
 */

/** 네이버가 주는 경기 상태. **`betting_events.status`·`kbo_games.status` 와 다른 축이다.** */
export type NaverGameStatus =
  'READY' | 'BEFORE' | 'STARTED' | 'RESULT' | 'CANCEL' | 'SUSPENDED';

/** 팀 기록 요약 — 안타(h)·실책(e)·볼넷(b)과 득점(r). 경기 전에는 없다. */
export interface Rheb {
  r: number;
  h: number;
  e: number;
  b: number;
}

/** 현재 타자 기록. 이닝 교대 중에는 없다. */
export interface BatterStats {
  name: string;
  pcode: string;
  /** `.312` 형태. 앞의 0 을 떼어 야구 관례대로 쓴다 */
  seasonAvg: string | null;
  /** `3타수 1안타 1타점` — 값이 있는 항목만 이어 붙인다 */
  todayLine: string | null;
}

/** 현재 투수 기록. 이닝 교대 중에는 없다. */
export interface PitcherStats {
  name: string;
  pcode: string;
  seasonEra: string | null;
  /** `6이닝 2실점 7삼진` */
  todayLine: string | null;
}

/** 타순표 한 칸. 교체로 같은 타순이 중복되면 현재 선수만 남는다. */
export interface LineupSlot {
  batOrder: number;
  /** 포지션 첫 글자 (`중`). 비면 `-` */
  pos: string;
  name: string;
  pcode: string;
  todayAvg: string | null;
  /** `1-3` (안타-타수) */
  hitAb: string | null;
}

/**
 * 현재 타석의 투구 하나 — 스트라이크존 차트용.
 *
 * 좌표는 피트 단위 야구 관례 좌표계다. `x` 는 플레이트 통과 수평 위치,
 * `z` 는 투구 추적(PTS) 운동학으로 계산한 높이라 **데이터가 없으면 `null`** 이다.
 */
export interface PitchMark {
  num: number;
  /** 투구 결과 코드 (`B`·`S`·`T`·`F`·`H` 등) */
  result: string;
  resultText: string;
  stuff: string | null;
  speedKmh: number | null;
  x: number | null;
  z: number | null;
  /** 스트라이크존 상단. PTS 값이 없으면 기본값이 들어간다 */
  topSz: number;
  bottomSz: number;
  stance: string | null;
}

/** 한 이닝(초/말)에 있었던 중계 묶음. 실제로 일어난 순서대로 담긴다. */
export interface InningPlayGroup {
  inning: number;
  topBottom: 'top' | 'bottom';
  texts: string[];
}

/**
 * 한 경기의 중계 스냅샷.
 *
 * **중계가 아직 없어도(경기 전) 이 객체는 만들어진다** — 일정으로 채울 수 있는 칸만 차고
 * 중계 유래 필드는 빈 배열·`null` 이 된다. 화면이 스코어보드를 그릴 수 있게 하려는 것이다.
 */
export interface RelaySnapshot {
  /** 네이버 경기 번호 (`20260911KTLT02026`). 프론트는 몰라도 되고 참고용으로만 싣는다 */
  gameId: string;
  status: NaverGameStatus;
  /** 네이버에서 받아온 시각. DTO 가 ISO 8601 UTC 문자열로 바꾼다 */
  fetchedAt: Date;

  awayTeamName: string;
  homeTeamName: string;
  awayScore: number;
  homeScore: number;

  inning: number;
  topBottom: 'top' | 'bottom';
  ball: number;
  strike: number;
  out: number;
  bases: { first: boolean; second: boolean; third: boolean };

  batterStats: BatterStats | null;
  pitcherStats: PitcherStats | null;
  currentBatterPcode: string | null;

  /** 최신순 중복 제거 중계 텍스트 (최대 30) */
  recentPlays: string[];
  inningPlays: InningPlayGroup[];
  /** 이닝별 득점. 아직 치르지 않은 이닝은 `-` */
  inningLine: { home: string[]; away: string[] };
  currentAtBatPitches: PitchMark[];
  lineups: { home: LineupSlot[]; away: LineupSlot[] } | null;

  /**
   * 네이버가 주는 **승리 확률** (0~100).
   *
   * ⚠️ 사전 정보(`AiPort`)의 `winRate` 는 **승률**이라 뜻이 다르다. 섞어 읽으면 안 된다.
   */
  winRate: { home: number; away: number } | null;

  /**
   * 경기 시작 시각. **네이버 원본 문자열이고 오프셋이 없다** (`2026-09-11T18:30:00`).
   *
   * `api_convention` §5(응답은 ISO 8601 UTC)와 `~At` 접미사 규칙을 둘 다 어기는 유일한
   * 필드다. 그래도 손대지 않는 것은 이 응답이 프로토타입 타입의 **그대로 옮김**이어서,
   * 여기만 고치면 어디를 바꾸고 어디를 안 바꿨는지 프론트가 따로 외워야 하기 때문이다.
   * **KST 로 읽는다.** 정확한 시각이 필요하면 이벤트 상세의 `startsAt`(ISO UTC)을 쓴다.
   */
  gameDateTime: string;
  stadium: string | null;
  weather: string | null;
  broadChannel: string | null;
  homeTeamEmblemUrl: string | null;
  awayTeamEmblemUrl: string | null;

  winner: 'HOME' | 'AWAY' | 'DRAW' | null;
  homeStarter: string | null;
  awayStarter: string | null;
  winPitcher: string | null;
  losePitcher: string | null;
  homeRheb: Rheb | null;
  awayRheb: Rheb | null;
}

/** 중계 조회 인자. 날짜·팀명은 `kbo_games` 에 저장된 값을 그대로 넘긴다. */
export interface FetchRelaySnapshotParams {
  /** KST 달력 날짜 `YYYY-MM-DD` */
  gameDate: string;
  awayTeam: string;
  homeTeam: string;
}

export interface KboRelayPort {
  /**
   * 그 날짜·팀 조합의 중계 스냅샷을 받아온다.
   *
   * **네이버 경기 번호 해석이 이 안에서 끝난다** — 호출자는 `gameId` 를 모른다
   * (`clients/README.md` — 정규화는 어댑터 안에서 끝낸다).
   *
   * @returns 네이버 일정에서 그 경기를 찾지 못하면 `null`
   * @throws {KboRelayError} 네이버 호출 실패 · 응답 형식 불일치
   */
  fetchSnapshot(
    params: FetchRelaySnapshotParams,
  ): Promise<RelaySnapshot | null>;
}

/**
 * 네이버 중계 조회 실패.
 *
 * **"경기를 못 찾음" 은 여기로 오지 않는다** — 그건 `null` 이다. 둘을 나눈 이유는
 * 호출자가 실제로 분기하기 때문이다: 못 찾음은 404 `RELAY_NOT_AVAILABLE`,
 * 이 예외는 502 `RELAY_UPSTREAM_FAILED` 다. (`AiError` 가 분류를 두지 않은 것과 반대다 —
 * 그쪽은 모든 실패의 대응이 같았다.)
 *
 * 진단은 `message` 로 갚는다 — **어느 호출이었는지 · HTTP 상태 코드 · 응답 본문 앞부분**을
 * 담는다. 비공식 API 라 무공지로 바뀔 수 있어(`fetchSchedule` 의 `date=` 파라미터가 실제로
 * 폐기된 적이 있다), 로그만 보고 어디가 어떻게 깨졌는지 알 수 있어야 한다.
 */
export class KboRelayError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'KboRelayError';
  }
}

/** KboRelayPort DI 토큰 */
export const KBO_RELAY_PORT = Symbol('KBO_RELAY_PORT');
