// kbo-cli(src/types.ts) 에서 웹 프로토타입에 필요한 필드만 이식.

export type GameStatus = "READY" | "BEFORE" | "STARTED" | "RESULT" | "CANCEL" | "SUSPENDED";

export interface ScheduleGame {
  gameId: string;
  categoryId: string;
  homeTeamCode: string;
  homeTeamName: string;
  homeTeamScore: number;
  awayTeamCode: string;
  awayTeamName: string;
  awayTeamScore: number;
  statusCode: GameStatus;
  statusInfo: string;
  gameDateTime: string;
  cancel: boolean;
  suspended: boolean;
  stadium?: string | null;
  weatherInfo?: { weather?: string } | null;
  broadChannel?: string | null;
  homeTeamEmblemUrl?: string | null;
  awayTeamEmblemUrl?: string | null;
  winner?: "HOME" | "AWAY" | "DRAW" | null;
  homeStarterName?: string | null;
  awayStarterName?: string | null;
  winPitcherName?: string | null;
  losePitcherName?: string | null;
  homeTeamRheb?: number[] | null;
  awayTeamRheb?: number[] | null;
}

export interface RHEB {
  r: number;
  h: number;
  e: number;
  b: number;
}

export interface LineupPlayer {
  name: string;
  pcode: string;
  posName?: string;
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

// 타순표 한 칸. 교체로 같은 batOrder 가 중복되면 seqno 최대(현재 선수)만 남긴다.
export interface LineupSlot {
  batOrder: number;
  pos: string;
  name: string;
  pcode: string;
  todayAvg: string | null;
  hitAb: string | null;
}

// 투구 위치 추적(PTS) 원소. 좌표·속도·가속도는 피트/초 단위 야구 관례 좌표계.
export interface PtsPitch {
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

// 현재(최신) 타석의 투구 하나 — 스트라이크존 차트 렌더용.
export interface PitchMark {
  num: number;
  result: string; // pitchResult 코드 (B/S/T/F/H 등)
  resultText: string;
  stuff: string | null;
  speedKmh: number | null;
  x: number | null; // 플레이트 통과 수평 위치 (ft)
  z: number | null; // 플레이트 통과 높이 (ft, 운동학 계산)
  topSz: number;
  bottomSz: number;
  stance: string | null;
}

export interface CurrentGameState {
  homeScore: string;
  awayScore: string;
  pitcher: string;
  batter: string;
  ball: string;
  strike: string;
  out: string;
  base1: string;
  base2: string;
  base3: string;
}

export interface TextRelayOption {
  text: string;
  type?: number;
  seqno?: number;
  // type===1 (투구) 옵션에만 실리는 투구 정보.
  speed?: string | number | null;
  stuff?: string | null;
  pitchResult?: string | null;
  pitchNum?: number | null;
}

export interface MetricOption {
  homeTeamWinRate?: number; // 0~100
  awayTeamWinRate?: number;
}

export interface TextRelay {
  title: string;
  no: number;
  inn: number;
  homeOrAway: string;
  textOptions: TextRelayOption[];
  ptsOptions?: PtsPitch[];
  metricOption?: MetricOption;
}

export interface TextRelayData {
  gameId: string;
  inn: number;
  homeOrAway: string;
  inningScore: { home: Record<string, string>; away: Record<string, string> };
  homeEntry: { batter: LineupPlayer[]; pitcher: LineupPlayer[] };
  awayEntry: { batter: LineupPlayer[]; pitcher: LineupPlayer[] };
  homeLineup: { batter: LineupPlayer[]; pitcher: LineupPlayer[] };
  awayLineup: { batter: LineupPlayer[]; pitcher: LineupPlayer[] };
  currentGameState: CurrentGameState;
  textRelays: TextRelay[];
  lastValidMetricOption?: MetricOption;
}

export interface BatterStats {
  name: string;
  pcode: string;
  seasonAvg: string | null;
  todayLine: string | null;
}

export interface PitcherStats {
  name: string;
  pcode: string;
  seasonEra: string | null;
  todayLine: string | null;
}

// 이닝별 중계 — 실제 네이버 중계처럼 "N회초/N회말" 단위로 지금까지의 플레이를 묶어서 보여준다.
export interface InningPlayGroup {
  inning: number;
  topBottom: "top" | "bottom";
  texts: string[];
}

export interface NormalizedGame {
  gameId: string;
  homeTeamName: string;
  awayTeamName: string;
  homeScore: number;
  awayScore: number;
  inning: number;
  topBottom: "top" | "bottom";
  ball: number;
  strike: number;
  out: number;
  bases: { first: boolean; second: boolean; third: boolean };
  batterStats: BatterStats | null;
  pitcherStats: PitcherStats | null;
  recentPlays: string[];
  inningPlays: InningPlayGroup[];
  inningLine: { home: string[]; away: string[] };
  currentAtBatPitches: PitchMark[]; // 현재(최신) 타석의 투구들, num 오름차순
  lineups: { home: LineupSlot[]; away: LineupSlot[] } | null;
  currentBatterPcode: string | null;
  winRate: { home: number; away: number } | null; // 승리 확률 (0~100)
  status: GameStatus;
  fetchedAt: number;
  gameDateTime: string;
  stadium: string | null;
  weather: string | null;
  broadChannel: string | null;
  homeTeamEmblemUrl: string | null;
  awayTeamEmblemUrl: string | null;
  winner: "HOME" | "AWAY" | "DRAW" | null;
  homeStarter: string | null;
  awayStarter: string | null;
  winPitcher: string | null;
  losePitcher: string | null;
  homeRheb: RHEB | null;
  awayRheb: RHEB | null;
}
