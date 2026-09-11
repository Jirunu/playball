/**
 * @file 네이버 스포츠 응답 타입 (wire types)
 * @description `api-gw.sports.naver.com` 이 주는 JSON 의 모양. 프로토타입
 * `ai/kbo-web-prototype/lib/kbo/types.ts` 에서 정규화에 필요한 필드만 옮겼다.
 *
 * **비공식 API 라 이 선언은 계약이 아니라 관측이다.** 값이 빠지거나 이름이 바뀔 수 있어
 * 선택값이 많고, 정규화(`naver-normalize.ts`)가 모든 잎 필드를 방어적으로 읽는다.
 * 구조가 통째로 어긋나는 경우만 `naver-kbo-relay.adapter.ts` 의 얕은 검증이 걸러 502 로 만든다.
 */

/** 네이버 경기 상태. `betting_events.status`·`kbo_games.status` 와 다른 축이다. */
export type NaverStatusCode =
  'READY' | 'BEFORE' | 'STARTED' | 'RESULT' | 'CANCEL' | 'SUSPENDED';

/**
 * 일정 응답의 경기 하나.
 *
 * ⚠️ **목록(`/schedule/games`)과 단건(`/schedule/games/{gameId}`)이 같은 타입인데 채워지는
 * 칸이 다르다.** 목록에는 구장·선발투수·날씨가 비어 있어 단건으로 보강한다.
 */
export interface NaverScheduleGame {
  gameId: string;
  categoryId: string;
  homeTeamName: string;
  homeTeamScore: number;
  awayTeamName: string;
  awayTeamScore: number;
  statusCode: NaverStatusCode;
  /** 오프셋 없는 KST 문자열 (`2026-09-11T18:30:00`) */
  gameDateTime: string;
  stadium?: string | null;
  weatherInfo?: { weather?: string } | null;
  broadChannel?: string | null;
  homeTeamEmblemUrl?: string | null;
  awayTeamEmblemUrl?: string | null;
  winner?: 'HOME' | 'AWAY' | 'DRAW' | null;
  homeStarterName?: string | null;
  awayStarterName?: string | null;
  winPitcherName?: string | null;
  losePitcherName?: string | null;
  /** `[득점, 안타, 실책, 볼넷]`. 경기 전에는 없다 */
  homeTeamRheb?: number[] | null;
  awayTeamRheb?: number[] | null;
}

/** 라인업·엔트리에 실리는 선수 하나. 타자·투수가 같은 타입을 쓴다. */
export interface NaverLineupPlayer {
  name: string;
  pcode: string;
  posName?: string;
  /** 교체 순서. 같은 타순이 둘이면 이 값이 큰 쪽이 현재 선수다 */
  seqno?: number;
  batOrder?: number;
  ab?: number;
  hit?: number;
  hr?: number;
  rbi?: number;
  bb?: number;
  so?: number;
  pa?: number;
  seasonHra?: number;
  todayHra?: number;
  kk?: number;
  er?: number;
  inn?: string;
  seasonEra?: string;
  todayEra?: number;
}

/** 투구 추적(PTS) 원소. 좌표·속도·가속도는 피트/초 단위 야구 관례 좌표계다. */
export interface NaverPtsPitch {
  ballcount?: number;
  crossPlateX?: number;
  crossPlateY?: number;
  topSz?: number;
  bottomSz?: number;
  y0?: number;
  z0?: number;
  vy0?: number;
  vz0?: number;
  ay?: number;
  az?: number;
  stance?: string;
}

/** 볼카운트·주자 — 전부 문자열로 온다. */
export interface NaverCurrentGameState {
  homeScore: string;
  awayScore: string;
  pitcher: string;
  batter: string;
  ball: string;
  strike: string;
  out: string;
  /** `"0"` 또는 빈 문자열이면 비어 있다 */
  base1: string;
  base2: string;
  base3: string;
}

/** 중계 한 줄. `type === 1` 이면 투구이고 투구 정보가 함께 실린다. */
export interface NaverTextRelayOption {
  text: string;
  type?: number;
  seqno?: number;
  speed?: string | number | null;
  stuff?: string | null;
  pitchResult?: string | null;
  pitchNum?: number | null;
}

/** 승리 확률(0~100). 경기 초반에는 `0/0` 센티널이 온다. */
export interface NaverMetricOption {
  homeTeamWinRate?: number;
  awayTeamWinRate?: number;
}

/** 타석 하나의 중계 묶음. */
export interface NaverTextRelay {
  title: string;
  no: number;
  inn: number;
  /** `"0"` 이면 원정 공격(초) */
  homeOrAway: string;
  textOptions: NaverTextRelayOption[];
  ptsOptions?: NaverPtsPitch[];
  metricOption?: NaverMetricOption;
}

/** 중계 응답 본체. **경기 전에는 응답에 `null` 로 온다.** */
export interface NaverTextRelayData {
  gameId: string;
  inn: number;
  homeOrAway: string;
  inningScore: { home: Record<string, string>; away: Record<string, string> };
  homeEntry: { batter: NaverLineupPlayer[]; pitcher: NaverLineupPlayer[] };
  awayEntry: { batter: NaverLineupPlayer[]; pitcher: NaverLineupPlayer[] };
  homeLineup: { batter: NaverLineupPlayer[]; pitcher: NaverLineupPlayer[] };
  awayLineup: { batter: NaverLineupPlayer[]; pitcher: NaverLineupPlayer[] };
  currentGameState: NaverCurrentGameState;
  textRelays: NaverTextRelay[];
  lastValidMetricOption?: NaverMetricOption;
}
