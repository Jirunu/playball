// 데모/시연용 목업 — 실제 라이브 경기가 없을 때도 진행되는 화면을 보여주기 위해
// 시간 기반(Date.now())으로 프레임을 순환시킨다. 서버 상태를 따로 들고 있지 않아
// 여러 탭/새로고침에서도 같은 시점엔 같은 프레임을 본다.
import type { LineupSlot, NormalizedGame, PitchMark } from "./types";

export const MOCK_GAME_ID = "MOCK-LIVE";
export const MOCK_RESULT_ID = "MOCK-RESULT";
export const MOCK_BEFORE_ID = "MOCK-BEFORE";

export const FRAME_MS = 3000; // 폴링 주기와 맞춰 한 프레임씩 진행

type Frame = Omit<
  NormalizedGame,
  | "gameId"
  | "fetchedAt"
  | "gameDateTime"
  | "stadium"
  | "weather"
  | "broadChannel"
  | "winner"
  | "homeStarter"
  | "awayStarter"
  | "winPitcher"
  | "losePitcher"
  | "homeRheb"
  | "awayRheb"
>;

const common = {
  homeTeamName: "삼성",
  awayTeamName: "KT",
};

const AWAY_LINEUP: LineupSlot[] = [
  { batOrder: 1, pos: "우", name: "강백호", pcode: "away-1", todayAvg: ".333", hitAb: "1-3" },
  { batOrder: 2, pos: "3", name: "황재균", pcode: "away-2", todayAvg: ".500", hitAb: "1-2" },
  { batOrder: 3, pos: "1", name: "박병호", pcode: "away-3", todayAvg: null, hitAb: "0-1" },
  { batOrder: 4, pos: "포", name: "장성우", pcode: "away-4", todayAvg: null, hitAb: "0-1" },
  { batOrder: 5, pos: "좌", name: "배정대", pcode: "away-5", todayAvg: null, hitAb: null },
  { batOrder: 6, pos: "중", name: "심우준", pcode: "away-6", todayAvg: null, hitAb: null },
  { batOrder: 7, pos: "2", name: "김민혁", pcode: "away-7", todayAvg: null, hitAb: null },
  { batOrder: 8, pos: "유", name: "문상철", pcode: "away-8", todayAvg: null, hitAb: null },
  { batOrder: 9, pos: "투", name: "고영표", pcode: "away-9", todayAvg: null, hitAb: null },
];

const HOME_LINEUP: LineupSlot[] = [
  { batOrder: 1, pos: "중", name: "김지찬", pcode: "home-1", todayAvg: ".250", hitAb: "1-4" },
  { batOrder: 2, pos: "유", name: "김영웅", pcode: "home-2", todayAvg: ".000", hitAb: "0-2" },
  { batOrder: 3, pos: "좌", name: "구자욱", pcode: "home-3", todayAvg: null, hitAb: "1-2" },
  { batOrder: 4, pos: "지", name: "이재현", pcode: "home-4", todayAvg: null, hitAb: null },
  { batOrder: 5, pos: "포", name: "강민호", pcode: "home-5", todayAvg: null, hitAb: null },
  { batOrder: 6, pos: "1", name: "디아즈", pcode: "home-6", todayAvg: null, hitAb: null },
  { batOrder: 7, pos: "3", name: "김성윤", pcode: "home-7", todayAvg: null, hitAb: null },
  { batOrder: 8, pos: "2", name: "김성윤", pcode: "home-8", todayAvg: null, hitAb: null },
  { batOrder: 9, pos: "투", name: "원태인", pcode: "home-9", todayAvg: null, hitAb: null },
];

const lineups = { home: HOME_LINEUP, away: AWAY_LINEUP };

const SZ = { topSz: 3.4, bottomSz: 1.6 } as const;

type Bases = { first: boolean; second: boolean; third: boolean };

// 투구 1구 정의. 결과 코드는 API 원본과 동일: B볼 S헛스윙 T루킹 F파울 H타격(인플레이).
interface PitchDef {
  result: PitchMark["result"];
  resultText: string;
  stuff: string;
  speedKmh: number;
  x: number;
  z: number;
  stance: "L" | "R";
}

// 한 타석. pitches 를 실제 야구 카운트 규칙(파울은 2스트라이크 이후 무시,
// 3번째 스트라이크는 아웃)으로 누적 적용해 "투구 1개씩" 프레임을 자동 생성한다.
interface AtBatDef {
  inning: number;
  topBottom: "top" | "bottom";
  homeScore: number;
  awayScore: number;
  outsBefore: number;
  bases: Bases;
  batter: { name: string; pcode: string; avg: string | null; todayLine: string | null };
  pitcher: { name: string; era: string; todayLine: string };
  inningLine: { home: string[]; away: string[] };
  winRate: { away: number; home: number };
  // 이 타석 시작 시점에 보여줄 최근 플레이 — 보통 직전 타석 결과.
  recentBefore: string[];
  pitches: PitchDef[];
}

// AtBatDef 하나 → [0구 프레임, 1구 프레임, ..., N구 프레임] (N+1개).
function buildAtBat(ab: AtBatDef): Frame[] {
  const frames: Frame[] = [];
  let ball = 0;
  let strike = 0;
  let out = ab.outsBefore;
  const shown: PitchMark[] = [];

  const makeFrame = (recentPlays: string[]): Frame => ({
    ...common,
    status: "STARTED",
    homeScore: ab.homeScore,
    awayScore: ab.awayScore,
    inning: ab.inning,
    topBottom: ab.topBottom,
    ball,
    strike,
    out,
    bases: ab.bases,
    batterStats: { name: ab.batter.name, seasonAvg: ab.batter.avg, todayLine: ab.batter.todayLine },
    pitcherStats: { name: ab.pitcher.name, seasonEra: ab.pitcher.era, todayLine: ab.pitcher.todayLine },
    recentPlays,
    inningLine: ab.inningLine,
    currentAtBatPitches: [...shown],
    lineups,
    currentBatterPcode: ab.batter.pcode,
    winRate: ab.winRate,
  });

  frames.push(makeFrame(ab.recentBefore));

  for (let i = 0; i < ab.pitches.length; i++) {
    const p = ab.pitches[i]!;
    const num = i + 1;
    shown.push({
      num,
      result: p.result,
      resultText: p.resultText,
      stuff: p.stuff,
      speedKmh: p.speedKmh,
      x: p.x,
      z: p.z,
      stance: p.stance,
      ...SZ,
    });

    if (p.result === "B") ball = Math.min(3, ball + 1);
    else if (p.result === "S" || p.result === "T") {
      if (strike < 2) strike += 1;
      else out += 1; // 3번째 스트라이크 → 삼진 아웃 (표시상 스트라이크는 2에서 고정)
    } else if (p.result === "F" && strike < 2) {
      strike += 1; // 파울은 2스트라이크 이후엔 카운트에 영향 없음
    }
    // H(타격)는 인플레이 — 볼/스트라이크에 영향 없음.

    const inn = `${ab.inning}회${ab.topBottom === "top" ? "초" : "말"}`;
    frames.push(makeFrame([`${inn} ${ab.batter.name} 타석 · ${ball}B ${strike}S`, ...ab.recentBefore]));
  }

  return frames;
}

const PITCHER_5TOP = { name: "원태인", era: "2.98", todayLine: "4이닝 1자책 4K" };
const PITCHER_5TOP_2 = { name: "원태인", era: "3.05", todayLine: "4이닝 2자책 4K" };
const PITCHER_5BOTTOM = { name: "고영표", era: "3.41", todayLine: "4이닝 1자책 6K" };
const PITCHER_HOME_L1 = { name: "원태인", era: "2.95", todayLine: "5이닝 1자책 5K" };
const PITCHER_HOME_L2 = { name: "원태인", era: "2.88", todayLine: "8이닝 1자책 9K" };
const PITCHER_AWAY_L1 = { name: "고영표", era: "3.35", todayLine: "5이닝 1자책 7K" };
const PITCHER_AWAY_L2 = { name: "고영표", era: "3.15", todayLine: "8이닝 1자책 11K" };
const INN5 = { home: ["0", "1", "0", "0", "-"], away: ["1", "0", "0", "1", "0"] };
const INN5_SCORED = { home: ["0", "1", "0", "0", "-"], away: ["1", "0", "0", "1", "1"] };
const INN6A = { home: ["0", "1", "0", "0", "0", "-"], away: ["1", "0", "0", "1", "1", "0"] };
const INN6B = { home: ["0", "1", "0", "0", "0", "0"], away: ["1", "0", "0", "1", "1", "0"] };
const INN6C = { home: ["0", "1", "0", "0", "0", "1"], away: ["1", "0", "0", "1", "1", "0"] };
const INN7A = { home: ["0", "1", "0", "0", "0", "1", "-"], away: ["1", "0", "0", "1", "1", "0", "0"] };
const INN7B = { home: ["0", "1", "0", "0", "0", "1", "0"], away: ["1", "0", "0", "1", "1", "0", "0"] };
const INN8A = { home: ["0", "1", "0", "0", "0", "1", "0", "-"], away: ["1", "0", "0", "1", "1", "0", "0", "0"] };
const INN8B = { home: ["0", "1", "0", "0", "0", "1", "0", "0"], away: ["1", "0", "0", "1", "1", "0", "0", "0"] };
const INN9A = { home: ["0", "1", "0", "0", "0", "1", "0", "0", "-"], away: ["1", "0", "0", "1", "1", "0", "0", "0", "0"] };
const INN9B = { home: ["0", "1", "0", "0", "0", "1", "0", "0", "0"], away: ["1", "0", "0", "1", "1", "0", "0", "0", "0"] };

const FRAMES: Frame[] = [
  // 강백호 (선두타자, 주자 없음)
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 1,
    awayScore: 2,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "강백호", pcode: "away-1", avg: ".312", todayLine: "1타수 0안타" },
    pitcher: PITCHER_5TOP,
    inningLine: INN5,
    winRate: { away: 58, home: 42 },
    recentBefore: ["4회말 삼성 무득점", "4회초 안치홍 좌익수 뜬공 아웃"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 148, x: -1.2, z: 2.0, stance: "L" },
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 135, x: 0.3, z: 2.2, stance: "L" },
      { result: "H", resultText: "우전안타", stuff: "슬라이더", speedKmh: 138, x: 0.4, z: 2.1, stance: "L" },
    ],
  }),
  // 황재균 (1루 강백호)
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 1,
    awayScore: 2,
    outsBefore: 0,
    bases: { first: true, second: false, third: false },
    batter: { name: "황재균", pcode: "away-2", avg: ".288", todayLine: "2타수 1안타" },
    pitcher: PITCHER_5TOP,
    inningLine: INN5,
    winRate: { away: 63, home: 37 },
    recentBefore: ["5회초 강백호 우전안타 출루"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "체인지업", speedKmh: 128, x: -1.4, z: 1.9, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 150, x: 0.1, z: 3.1, stance: "R" },
      { result: "F", resultText: "파울", stuff: "슬라이더", speedKmh: 133, x: 0.9, z: 2.0, stance: "R" },
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 149, x: -1.6, z: 2.6, stance: "R" },
      { result: "H", resultText: "2루타", stuff: "슬라이더", speedKmh: 141, x: 0.5, z: 2.3, stance: "R" },
    ],
  }),
  // 박병호 (2루 황재균, 강백호 득점 3-1)
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: true, third: false },
    batter: { name: "박병호", pcode: "away-3", avg: ".265", todayLine: "1타수 0안타" },
    pitcher: PITCHER_5TOP_2,
    inningLine: INN5_SCORED,
    winRate: { away: 74, home: 26 },
    recentBefore: ["5회초 황재균 2루타, 강백호 득점 (3-1)"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 151, x: -1.5, z: 2.4, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "커브", speedKmh: 122, x: 0.2, z: 1.4, stance: "R" },
      { result: "F", resultText: "파울", stuff: "슬라이더", speedKmh: 130, x: 0.8, z: 2.1, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 134, x: -0.3, z: 1.7, stance: "R" },
    ],
  }),
  // 장성우 (박병호 삼진, 2루 황재균 그대로 · out1)
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: true, third: false },
    batter: { name: "장성우", pcode: "away-4", avg: ".274", todayLine: "1타수 0안타" },
    pitcher: PITCHER_5TOP_2,
    inningLine: INN5_SCORED,
    winRate: { away: 76, home: 24 },
    recentBefore: ["5회초 박병호 헛스윙 삼진 아웃"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "커브", speedKmh: 125, x: -1.3, z: 1.8, stance: "R" },
      { result: "H", resultText: "좌익수 뜬공", stuff: "포심", speedKmh: 150, x: 0.5, z: 2.5, stance: "R" },
    ],
  }),
  // 배정대 (장성우 뜬공 아웃, 2루 황재균 그대로 · out2)
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: true, third: false },
    batter: { name: "배정대", pcode: "away-5", avg: null, todayLine: null },
    pitcher: PITCHER_5TOP_2,
    inningLine: INN5_SCORED,
    winRate: { away: 78, home: 22 },
    recentBefore: ["5회초 장성우 좌익수 뜬공 아웃"],
    pitches: [
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 152, x: 0.0, z: 2.0, stance: "R" },
      { result: "H", resultText: "2루수 땅볼 아웃", stuff: "포심", speedKmh: 150, x: -0.2, z: 1.9, stance: "R" },
    ],
  }),
  // 구자욱 (5회말 시작, 삼성 공격)
  ...buildAtBat({
    inning: 5,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "구자욱", pcode: "home-3", avg: ".329", todayLine: "2타수 1안타" },
    pitcher: PITCHER_5BOTTOM,
    inningLine: INN5_SCORED,
    winRate: { away: 81, home: 19 },
    recentBefore: ["5회초 배정대 2루수 땅볼 아웃 · 이닝 종료", "5회초 장성우 좌익수 뜬공 아웃"],
    pitches: [],
  }),
  // 이재현 (구자욱 유격수 땅볼 아웃 · out1)
  ...buildAtBat({
    inning: 5,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "이재현", pcode: "home-4", avg: ".251", todayLine: "1타수 0안타" },
    pitcher: PITCHER_5BOTTOM,
    inningLine: INN5_SCORED,
    winRate: { away: 83, home: 17 },
    recentBefore: ["5회말 구자욱 유격수 땅볼 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 133, x: 0.2, z: 2.0, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 138, x: -0.1, z: 1.5, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 148, x: 0.3, z: 2.6, stance: "R" },
    ],
  }),
  // 강민호 (이재현 헛스윙 삼진 아웃 · out2)
  ...buildAtBat({
    inning: 5,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "강민호", pcode: "home-5", avg: ".268", todayLine: "1타수 0안타" },
    pitcher: PITCHER_5BOTTOM,
    inningLine: INN5_SCORED,
    winRate: { away: 84, home: 16 },
    recentBefore: ["5회말 이재현 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "1루수 땅볼 아웃", stuff: "포심", speedKmh: 146, x: -0.2, z: 1.8, stance: "R" },
    ],
  }),
  // 심우준 (6회초 시작 · KT 공격)
  ...buildAtBat({
    inning: 6,
    topBottom: "top",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "심우준", pcode: "away-6", avg: ".241", todayLine: "무안타" },
    pitcher: PITCHER_HOME_L1,
    inningLine: INN6A,
    winRate: { away: 85, home: 15 },
    recentBefore: ["5회말 강민호 1루수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "H", resultText: "유격수 땅볼 아웃", stuff: "포심", speedKmh: 149, x: -0.3, z: 2.1, stance: "R" },
    ],
  }),
  // 김민혁 (심우준 유격수 땅볼 아웃 · out1)
  ...buildAtBat({
    inning: 6,
    topBottom: "top",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "김민혁", pcode: "away-7", avg: ".256", todayLine: "무안타" },
    pitcher: PITCHER_HOME_L1,
    inningLine: INN6A,
    winRate: { away: 86, home: 14 },
    recentBefore: ["6회초 심우준 유격수 땅볼 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 134, x: 0.1, z: 1.9, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "포심", speedKmh: 150, x: 0.0, z: 2.4, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "커브", speedKmh: 121, x: -0.2, z: 1.3, stance: "R" },
    ],
  }),
  // 문상철 (김민혁 삼진 아웃 · out2)
  ...buildAtBat({
    inning: 6,
    topBottom: "top",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "문상철", pcode: "away-8", avg: ".223", todayLine: "무안타" },
    pitcher: PITCHER_HOME_L1,
    inningLine: INN6A,
    winRate: { away: 87, home: 13 },
    recentBefore: ["6회초 김민혁 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "좌익수 뜬공 아웃", stuff: "체인지업", speedKmh: 129, x: 0.4, z: 2.0, stance: "R" },
    ],
  }),
  // 디아즈 (6회말 시작 · 삼성 공격)
  ...buildAtBat({
    inning: 6,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "디아즈", pcode: "home-6", avg: ".302", todayLine: "1타수 1안타" },
    pitcher: PITCHER_AWAY_L1,
    inningLine: INN6B,
    winRate: { away: 88, home: 12 },
    recentBefore: ["6회초 문상철 좌익수 뜬공 아웃 · 이닝 종료"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "체인지업", speedKmh: 130, x: -1.3, z: 1.7, stance: "R" },
      { result: "H", resultText: "좌측 담장 넘어가는 솔로 홈런!", stuff: "포심", speedKmh: 147, x: 0.2, z: 2.3, stance: "R" },
    ],
  }),
  // 김성윤(7번) (디아즈 솔로 홈런, 2-3 · out0)
  ...buildAtBat({
    inning: 6,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "김성윤", pcode: "home-7", avg: ".244", todayLine: "무안타" },
    pitcher: PITCHER_AWAY_L1,
    inningLine: INN6C,
    winRate: { away: 75, home: 25 },
    recentBefore: ["6회말 디아즈 솔로 홈런 (2-3)"],
    pitches: [
      { result: "H", resultText: "우익수 뜬공 아웃", stuff: "슬라이더", speedKmh: 136, x: 0.5, z: 2.2, stance: "R" },
    ],
  }),
  // 김성윤(8번) (김성윤 뜬공 아웃 · out1)
  ...buildAtBat({
    inning: 6,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "김성윤", pcode: "home-8", avg: ".219", todayLine: "무안타" },
    pitcher: PITCHER_AWAY_L1,
    inningLine: INN6C,
    winRate: { away: 77, home: 23 },
    recentBefore: ["6회말 김성윤 우익수 뜬공 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 137, x: -0.1, z: 1.6, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "포심", speedKmh: 145, x: 0.0, z: 2.3, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "슬라이더", speedKmh: 132, x: 0.2, z: 1.4, stance: "R" },
    ],
  }),
  // 원태인(투수타석) (김성윤 삼진 아웃 · out2)
  ...buildAtBat({
    inning: 6,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "원태인", pcode: "home-9", avg: ".087", todayLine: "무안타" },
    pitcher: PITCHER_AWAY_L1,
    inningLine: INN6C,
    winRate: { away: 80, home: 20 },
    recentBefore: ["6회말 김성윤 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "3루수 땅볼 아웃", stuff: "체인지업", speedKmh: 128, x: -0.3, z: 1.9, stance: "R" },
    ],
  }),
  // 고영표(투수타석) (7회초 시작 · KT 공격)
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "고영표", pcode: "away-9", avg: ".061", todayLine: "무안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN7A,
    winRate: { away: 82, home: 18 },
    recentBefore: ["6회말 원태인 3루수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 135, x: 0.1, z: 1.8, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 151, x: -0.1, z: 2.5, stance: "R" },
    ],
  }),
  // 강백호 (고영표 삼진 아웃 · out1)
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "강백호", pcode: "away-1", avg: ".312", todayLine: "2타수 1안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN7A,
    winRate: { away: 83, home: 17 },
    recentBefore: ["7회초 고영표 루킹 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "중견수 뜬공 아웃", stuff: "포심", speedKmh: 150, x: 0.2, z: 2.2, stance: "L" },
    ],
  }),
  // 황재균 (강백호 뜬공 아웃 · out2)
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "황재균", pcode: "away-2", avg: ".288", todayLine: "2타수 2안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN7A,
    winRate: { away: 84, home: 16 },
    recentBefore: ["7회초 강백호 중견수 뜬공 아웃"],
    pitches: [
      { result: "H", resultText: "3루수 땅볼 아웃", stuff: "슬라이더", speedKmh: 137, x: -0.2, z: 2.0, stance: "R" },
    ],
  }),
  // 김지찬 (7회말 시작 · 삼성 공격)
  ...buildAtBat({
    inning: 7,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "김지찬", pcode: "home-1", avg: ".250", todayLine: "1타수 1안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN7B,
    winRate: { away: 85, home: 15 },
    recentBefore: ["7회초 황재균 3루수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "H", resultText: "중견수 뜬공 아웃", stuff: "체인지업", speedKmh: 127, x: 0.3, z: 2.1, stance: "R" },
    ],
  }),
  // 김영웅 (김지찬 뜬공 아웃 · out1)
  ...buildAtBat({
    inning: 7,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "김영웅", pcode: "home-2", avg: ".000", todayLine: "1타수 0안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN7B,
    winRate: { away: 86, home: 14 },
    recentBefore: ["7회말 김지찬 중견수 뜬공 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 136, x: -0.1, z: 1.5, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 133, x: 0.2, z: 1.9, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 149, x: 0.0, z: 2.6, stance: "R" },
    ],
  }),
  // 구자욱 (김영웅 삼진 아웃 · out2)
  ...buildAtBat({
    inning: 7,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "구자욱", pcode: "home-3", avg: ".329", todayLine: "3타수 2안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN7B,
    winRate: { away: 87, home: 13 },
    recentBefore: ["7회말 김영웅 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "유격수 땅볼 아웃", stuff: "슬라이더", speedKmh: 138, x: -0.2, z: 2.0, stance: "R" },
    ],
  }),
  // 박병호 (8회초 시작 · KT 공격)
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "박병호", pcode: "away-3", avg: ".265", todayLine: "2타수 0안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN8A,
    winRate: { away: 88, home: 12 },
    recentBefore: ["7회말 구자욱 유격수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 150, x: -1.4, z: 2.5, stance: "R" },
      { result: "H", resultText: "좌중간 2루타", stuff: "슬라이더", speedKmh: 134, x: 0.4, z: 2.1, stance: "R" },
    ],
  }),
  // 장성우 (박병호 2루타, 주자 2루 · out0)
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: true, third: false },
    batter: { name: "장성우", pcode: "away-4", avg: ".274", todayLine: "2타수 0안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN8A,
    winRate: { away: 86, home: 14 },
    recentBefore: ["8회초 박병호 좌중간 2루타"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 136, x: 0.1, z: 1.8, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 139, x: -0.2, z: 1.5, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 152, x: 0.0, z: 2.7, stance: "R" },
    ],
  }),
  // 배정대 (장성우 삼진 아웃, 주자 2루 그대로 · out1)
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: true, third: false },
    batter: { name: "배정대", pcode: "away-5", avg: null, todayLine: null },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN8A,
    winRate: { away: 89, home: 11 },
    recentBefore: ["8회초 장성우 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "우익수 뜬공 아웃", stuff: "체인지업", speedKmh: 129, x: 0.5, z: 2.0, stance: "R" },
    ],
  }),
  // 심우준 (배정대 뜬공 아웃, 주자 2루 남음 · out2)
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: true, third: false },
    batter: { name: "심우준", pcode: "away-6", avg: ".241", todayLine: "무안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN8A,
    winRate: { away: 90, home: 10 },
    recentBefore: ["8회초 배정대 우익수 뜬공 아웃"],
    pitches: [
      { result: "H", resultText: "유격수 땅볼 아웃 · 주자 잔루", stuff: "포심", speedKmh: 148, x: -0.3, z: 1.9, stance: "R" },
    ],
  }),
  // 이재현 (8회말 시작 · 삼성 공격)
  ...buildAtBat({
    inning: 8,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "이재현", pcode: "home-4", avg: ".251", todayLine: "1타수 0안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN8B,
    winRate: { away: 92, home: 8 },
    recentBefore: ["8회초 심우준 유격수 땅볼 아웃 · 이닝 종료(주자 잔루)"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 138, x: -0.1, z: 1.6, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "슬라이더", speedKmh: 135, x: 0.2, z: 1.4, stance: "R" },
    ],
  }),
  // 강민호 (이재현 삼진 아웃 · out1)
  ...buildAtBat({
    inning: 8,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "강민호", pcode: "home-5", avg: ".268", todayLine: "1타수 0안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN8B,
    winRate: { away: 90, home: 10 },
    recentBefore: ["8회말 이재현 루킹 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "우전 안타", stuff: "체인지업", speedKmh: 128, x: 0.3, z: 2.0, stance: "R" },
    ],
  }),
  // 디아즈 (강민호 안타, 주자 1루 · out1)
  ...buildAtBat({
    inning: 8,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: true, second: false, third: false },
    batter: { name: "디아즈", pcode: "home-6", avg: ".302", todayLine: "2타수 2안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN8B,
    winRate: { away: 93, home: 7 },
    recentBefore: ["8회말 강민호 우전 안타"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "슬라이더", speedKmh: 134, x: -1.2, z: 1.9, stance: "R" },
      { result: "H", resultText: "유격수 병살타 · 이닝 종료", stuff: "포심", speedKmh: 147, x: -0.1, z: 2.1, stance: "R" },
    ],
  }),
  // 김민혁 (9회초 시작 · KT 공격)
  ...buildAtBat({
    inning: 9,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "김민혁", pcode: "away-7", avg: ".256", todayLine: "무안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN9A,
    winRate: { away: 94, home: 6 },
    recentBefore: ["8회말 디아즈 유격수 병살타로 이닝 종료"],
    pitches: [
      { result: "H", resultText: "중견수 뜬공 아웃", stuff: "포심", speedKmh: 149, x: 0.2, z: 2.2, stance: "R" },
    ],
  }),
  // 문상철 (김민혁 뜬공 아웃 · out1)
  ...buildAtBat({
    inning: 9,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "문상철", pcode: "away-8", avg: ".223", todayLine: "무안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN9A,
    winRate: { away: 95, home: 5 },
    recentBefore: ["9회초 김민혁 중견수 뜬공 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 135, x: 0.1, z: 1.8, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "포심", speedKmh: 151, x: 0.0, z: 2.5, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "커브", speedKmh: 122, x: -0.2, z: 1.3, stance: "R" },
    ],
  }),
  // 고영표(투수타석) (문상철 삼진 아웃 · out2)
  ...buildAtBat({
    inning: 9,
    topBottom: "top",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "고영표", pcode: "away-9", avg: ".061", todayLine: "무안타" },
    pitcher: PITCHER_HOME_L2,
    inningLine: INN9A,
    winRate: { away: 96, home: 4 },
    recentBefore: ["9회초 문상철 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "1루수 땅볼 아웃 · 이닝 종료", stuff: "체인지업", speedKmh: 128, x: -0.3, z: 1.9, stance: "R" },
    ],
  }),
  // 김성윤(7번) (9회말 시작 · 삼성 마지막 공격)
  ...buildAtBat({
    inning: 9,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "김성윤", pcode: "home-7", avg: ".244", todayLine: "무안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN9B,
    winRate: { away: 90, home: 10 },
    recentBefore: ["9회초 고영표 1루수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "H", resultText: "좌전 안타", stuff: "포크", speedKmh: 137, x: 0.3, z: 2.0, stance: "R" },
    ],
  }),
  // 김성윤(8번) (김성윤 안타, 주자 1루 · out0)
  ...buildAtBat({
    inning: 9,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 0,
    bases: { first: true, second: false, third: false },
    batter: { name: "김성윤", pcode: "home-8", avg: ".219", todayLine: "무안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN9B,
    winRate: { away: 85, home: 15 },
    recentBefore: ["9회말 김성윤 좌전 안타"],
    pitches: [
      { result: "H", resultText: "희생번트 · 주자 2루 진루, 타자주자 아웃", stuff: "체인지업", speedKmh: 127, x: -0.1, z: 1.6, stance: "R" },
    ],
  }),
  // 원태인(투수타석) (희생번트 성공, 주자 2루 · out1)
  ...buildAtBat({
    inning: 9,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 1,
    bases: { first: false, second: true, third: false },
    batter: { name: "원태인", pcode: "home-9", avg: ".087", todayLine: "무안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN9B,
    winRate: { away: 80, home: 20 },
    recentBefore: ["9회말 김성윤 희생번트, 주자 2루 진루"],
    pitches: [
      { result: "H", resultText: "우익수 뜬공 아웃", stuff: "슬라이더", speedKmh: 136, x: 0.4, z: 2.1, stance: "R" },
    ],
  }),
  // 김지찬 (2사 2루 · 동점 주자 득점권, 라스트 찬스)
  ...buildAtBat({
    inning: 9,
    topBottom: "bottom",
    homeScore: 2,
    awayScore: 3,
    outsBefore: 2,
    bases: { first: false, second: true, third: false },
    batter: { name: "김지찬", pcode: "home-1", avg: ".250", todayLine: "2타수 2안타" },
    pitcher: PITCHER_AWAY_L2,
    inningLine: INN9B,
    winRate: { away: 65, home: 35 },
    recentBefore: ["9회말 원태인 우익수 뜬공 아웃", "9회말 김성윤 희생번트, 주자 2루 진루"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 150, x: -1.4, z: 2.4, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 137, x: 0.2, z: 1.9, stance: "R" },
    ],
  }),
];


export const MOCK_FRAME_COUNT = FRAMES.length;

// frameIndex 를 넘기면 그 프레임을 고정 반환(재생 위치 수동 조정), 생략하면
// 시간 기반 자동 재생.
export function mockNormalizedGame(frameIndex?: number): NormalizedGame {
  const idx =
    frameIndex != null
      ? Math.max(0, Math.min(FRAMES.length - 1, Math.floor(frameIndex)))
      : Math.floor(Date.now() / FRAME_MS) % FRAMES.length;
  const frame = FRAMES[idx]!;
  return {
    ...frame,
    gameId: MOCK_GAME_ID,
    fetchedAt: Date.now(),
    gameDateTime: new Date().toISOString(),
    stadium: "대구 삼성라이온즈파크 (목업)",
    weather: "맑음",
    broadChannel: "SPOTV",
    winner: null,
    homeStarter: "원태인",
    awayStarter: "고영표",
    winPitcher: null,
    losePitcher: null,
    homeRheb: null,
    awayRheb: null,
  };
}

export function mockResultGame(): NormalizedGame {
  return {
    gameId: MOCK_RESULT_ID,
    ...common,
    status: "RESULT",
    fetchedAt: Date.now(),
    gameDateTime: new Date().toISOString(),
    stadium: "대구 삼성라이온즈파크 (목업)",
    weather: "맑음",
    broadChannel: "SPOTV",
    winner: "AWAY",
    homeStarter: "원태인",
    awayStarter: "고영표",
    winPitcher: "고영표",
    losePitcher: "원태인",
    homeScore: 3,
    awayScore: 7,
    inning: 9,
    topBottom: "bottom",
    ball: 0,
    strike: 0,
    out: 3,
    bases: { first: false, second: false, third: false },
    batterStats: null,
    pitcherStats: null,
    recentPlays: [
      "9회말 삼성 무득점 · 경기 종료",
      "승리투수: 고영표",
      "패전투수: 원태인",
      "결승타: 황재균",
      "6회초 황재균 투런 홈런 (5-2)",
      "3구 볼", // SIMPLE_COUNT_RE 필터링 데모용
      "5회초 강백호 우전안타 출루",
    ],
    inningLine: {
      home: ["0", "1", "0", "0", "1", "0", "1", "0", "0"],
      away: ["1", "0", "0", "1", "1", "2", "0", "1", "1"],
    },
    currentAtBatPitches: [],
    lineups: null,
    currentBatterPcode: null,
    winRate: null,
    homeRheb: { r: 3, h: 7, e: 1, b: 2 },
    awayRheb: { r: 7, h: 11, e: 0, b: 5 },
  };
}

export function mockBeforeGame(): NormalizedGame {
  return {
    gameId: MOCK_BEFORE_ID,
    ...common,
    status: "BEFORE",
    fetchedAt: Date.now(),
    gameDateTime: `${new Date().toISOString().slice(0, 10)}T18:30:00`,
    stadium: "대구 삼성라이온즈파크 (목업)",
    weather: "맑음, 26°C",
    broadChannel: "SPOTV",
    winner: null,
    homeStarter: "원태인",
    awayStarter: "고영표",
    winPitcher: null,
    losePitcher: null,
    homeScore: 0,
    awayScore: 0,
    inning: 1,
    topBottom: "top",
    ball: 0,
    strike: 0,
    out: 0,
    bases: { first: false, second: false, third: false },
    batterStats: null,
    pitcherStats: null,
    recentPlays: [],
    inningLine: { home: [], away: [] },
    currentAtBatPitches: [],
    lineups: null,
    currentBatterPcode: null,
    winRate: null,
    homeRheb: null,
    awayRheb: null,
  };
}
