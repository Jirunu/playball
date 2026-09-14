// 데모/시연용 목업 — 실제 라이브 경기가 없을 때도 진행되는 화면을 보여주기 위해
// 시간 기반(Date.now())으로 프레임을 순환시킨다. 서버 상태를 따로 들고 있지 않아
// 여러 탭/새로고침에서도 같은 시점엔 같은 프레임을 본다.
import type { InningPlayGroup, LineupSlot, NormalizedGame, PitchMark } from "@/lib/kbo/types";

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
  awayTeamName: "KIA",
  homeTeamEmblemUrl: "https://sports-phinf.pstatic.net/team/kbo/default/SS.png",
  awayTeamEmblemUrl: "https://sports-phinf.pstatic.net/team/kbo/default/HT.png",
};

const AWAY_LINEUP: LineupSlot[] = [
  { batOrder: 1, pos: "좌", name: "박재현", pcode: "55636", todayAvg: ".333", hitAb: "1-3" },
  { batOrder: 2, pos: "2", name: "김선빈", pcode: "78603", todayAvg: ".500", hitAb: "1-2" },
  { batOrder: 3, pos: "3", name: "김도영", pcode: "52605", todayAvg: null, hitAb: "0-1" },
  { batOrder: 4, pos: "우", name: "나성범", pcode: "62947", todayAvg: null, hitAb: "0-1" },
  { batOrder: 5, pos: "지", name: "카스트로", pcode: "56626", todayAvg: null, hitAb: null },
  { batOrder: 6, pos: "포", name: "한준수", pcode: "68646", todayAvg: null, hitAb: null },
  { batOrder: 7, pos: "유", name: "하주석", pcode: "62700", todayAvg: null, hitAb: null },
  { batOrder: 8, pos: "1", name: "김태군", pcode: "78122", todayAvg: null, hitAb: null },
  { batOrder: 9, pos: "중", name: "김호령", pcode: "65653", todayAvg: null, hitAb: null },
];

const HOME_LINEUP: LineupSlot[] = [
  { batOrder: 1, pos: "중", name: "김지찬", pcode: "50458", todayAvg: ".250", hitAb: "1-4" },
  { batOrder: 2, pos: "유", name: "김영웅", pcode: "52430", todayAvg: ".000", hitAb: "0-2" },
  { batOrder: 3, pos: "좌", name: "구자욱", pcode: "62404", todayAvg: null, hitAb: "1-2" },
  { batOrder: 4, pos: "지", name: "이재현", pcode: "52415", todayAvg: null, hitAb: null },
  { batOrder: 5, pos: "포", name: "강민호", pcode: "74540", todayAvg: null, hitAb: null },
  { batOrder: 6, pos: "1", name: "디아즈", pcode: "54400", todayAvg: null, hitAb: null },
  { batOrder: 7, pos: "3", name: "김성윤", pcode: "67449", todayAvg: null, hitAb: null },
  { batOrder: 8, pos: "2", name: "김성윤", pcode: "67449", todayAvg: null, hitAb: null },
  { batOrder: 9, pos: "투", name: "원태인", pcode: "69446", todayAvg: null, hitAb: null },
];

const lineups = { home: HOME_LINEUP, away: AWAY_LINEUP };

// 이닝별 중계 — 실제 네이버 중계처럼 "N회초/N회말"로 묶어서 보여주는 목업용 전체 로그.
// 아래 FRAMES 의 recentBefore 서사를 그대로 옮긴 것 — 스크립트가 바뀌면 같이 맞춰야 한다.
const INNING_PLAYS: InningPlayGroup[] = [
  {
    inning: 1,
    topBottom: "top",
    texts: ["박재현 좌익수 뜬공 아웃", "김선빈 헛스윙 삼진 아웃", "김도영 유격수 땅볼 아웃 · 이닝 종료"],
  },
  {
    inning: 1,
    topBottom: "bottom",
    texts: ["김지찬 중견수 뜬공 아웃", "김영웅 2루수 땅볼 아웃", "구자욱 헛스윙 삼진 아웃 · 이닝 종료"],
  },
  {
    inning: 2,
    topBottom: "top",
    texts: ["나성범 우익수 뜬공 아웃", "카스트로 유격수 땅볼 아웃", "한준수 헛스윙 삼진 아웃 · 이닝 종료"],
  },
  {
    inning: 2,
    topBottom: "bottom",
    texts: ["이재현 1루수 땅볼 아웃", "강민호 중견수 뜬공 아웃", "디아즈 2루수 땅볼 아웃 · 이닝 종료"],
  },
  {
    inning: 3,
    topBottom: "top",
    texts: ["하주석 좌익수 뜬공 아웃", "김태군 헛스윙 삼진 아웃", "김호령 유격수 땅볼 아웃 · 이닝 종료"],
  },
  {
    inning: 3,
    topBottom: "bottom",
    texts: ["김성윤 3루수 땅볼 아웃", "김성윤 중견수 뜬공 아웃", "원태인 헛스윙 삼진 아웃 · 이닝 종료"],
  },
  {
    inning: 4,
    topBottom: "top",
    texts: [
      "나성범 안타로 출루",
      "카스트로 폭투로 2루 진루",
      "한준수 헛스윙 삼진 아웃",
      "하주석 좌익수 뜬공 아웃 · 이닝 종료",
    ],
  },
  {
    inning: 4,
    topBottom: "bottom",
    texts: ["디아즈 도루 실패 · 아웃", "김성윤 헛스윙 삼진 아웃", "원태인 좌익수 뜬공 아웃 · 이닝 종료"],
  },
  {
    inning: 5,
    topBottom: "top",
    texts: [
      "박재현 우전안타",
      "김선빈 2루수 땅볼 아웃",
      "김도영 좌중간 2루타 · 박재현 홈인 (1-0)",
      "나성범 중견수 뜬공 아웃",
      "카스트로 2루수 땅볼 아웃 · 이닝 종료",
    ],
  },
  {
    inning: 5,
    topBottom: "bottom",
    texts: ["구자욱 유격수 땅볼 아웃", "이재현 헛스윙 삼진 아웃", "강민호 1루수 땅볼 아웃 · 이닝 종료"],
  },
  {
    inning: 6,
    topBottom: "top",
    texts: ["한준수 유격수 땅볼 아웃", "하주석 헛스윙 삼진 아웃", "김태군 좌익수 뜬공 아웃 · 이닝 종료"],
  },
  {
    inning: 6,
    topBottom: "bottom",
    texts: [
      "디아즈 솔로 홈런 · 비거리 138m (1-1)",
      "김성윤 우익수 뜬공 아웃",
      "김성윤 헛스윙 삼진 아웃",
      "원태인 3루수 땅볼 아웃 · 이닝 종료",
    ],
  },
  {
    inning: 7,
    topBottom: "top",
    texts: [
      "김호령 우전 안타",
      "박재현 우전 안타 · 김호령 2루 진루",
      "김선빈 볼넷 · 만루",
      "김도영 만루 홈런! 비거리 128m (5-1)",
      "나성범 중견수 뜬공 아웃",
      "카스트로 3루수 땅볼 아웃",
      "한준수 좌익수 뜬공 아웃 · 이닝 종료",
    ],
  },
  {
    inning: 7,
    topBottom: "bottom",
    texts: ["김지찬 중견수 뜬공 아웃", "김영웅 헛스윙 삼진 아웃", "구자욱 유격수 땅볼 아웃 · 이닝 종료"],
  },
  {
    inning: 8,
    topBottom: "top",
    texts: [
      "하주석 우전 안타",
      "김태군 우중간 3루타 · 하주석 홈인 (6-1)",
      "김호령 좌전 안타 · 김태군 홈인 (7-1)",
      "박재현 좌중간 2루타 · 김호령 홈인 (8-1)",
      "김선빈 우전 안타 · 박재현 홈인 (9-1)",
      "김도영 중견수 뜬공 아웃",
      "나성범 3루수 땅볼 아웃 · 이닝 종료",
    ],
  },
  {
    inning: 8,
    topBottom: "bottom",
    texts: ["이재현 루킹 삼진 아웃", "강민호 유격수 병살타 · 이닝 종료"],
  },
  {
    inning: 9,
    topBottom: "top",
    texts: [
      "한준수 중견수 뜬공 아웃",
      "하주석 헛스윙 삼진 아웃",
      "김태군 좌중간 2루타 · 한준수 홈인 (10-1)",
      "김호령 유격수 땅볼 아웃",
      "박재현 3루수 땅볼 아웃 · 이닝 종료",
    ],
  },
  {
    inning: 9,
    topBottom: "bottom",
    texts: [
      "김성윤 좌전 안타",
      "김성윤 희생번트 · 주자 2루 진루",
      "원태인 우익수 뜬공 아웃",
      "김지찬 2루타 · 2루 주자 홈인",
    ],
  },
];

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
  pitcher: { name: string; pcode: string; era: string; todayLine: string };
  inningLine: { home: (string | number)[]; away: (string | number)[] };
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
  const inningLine = {
    home: ab.inningLine.home.map(String),
    away: ab.inningLine.away.map(String),
  };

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
    batterStats: {
      name: ab.batter.name,
      pcode: ab.batter.pcode,
      seasonAvg: ab.batter.avg,
      todayLine: ab.batter.todayLine,
    },
    pitcherStats: {
      name: ab.pitcher.name,
      pcode: ab.pitcher.pcode,
      seasonEra: ab.pitcher.era,
      todayLine: ab.pitcher.todayLine,
    },
    recentPlays,
    inningPlays: INNING_PLAYS,
    inningLine,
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

const PITCHER_HOME = { name: "원태인", pcode: "69446", era: "2.95", todayLine: "8이닝 1자책 9K" };
const PITCHER_AWAY = { name: "양현종", pcode: "77637", era: "3.35", todayLine: "8이닝 4자책 7K" };

// 1~4회는 이미 끝난 걸로 치고(양팀 무득점), 5회부터 실제로 보여준다.
const PRE5 = [0, 0, 0, 0] as const;

const FRAMES: Frame[] = [
  // ── 5회초 (KIA, 1번 박재현부터) — 1점 ──
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 0,
    awayScore: 0,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "박재현", pcode: "55636", avg: ".312", todayLine: "1타수 0안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5], away: [...PRE5, "-"] },
    winRate: { away: 55, home: 45 },
    recentBefore: [
      "4회말 디아즈 도루 실패 · 아웃",
      "4회초 나성범 폭투로 2루 진루",
      "4회말 삼성 무득점",
      "4회초 하주석 좌익수 뜬공 아웃",
    ],
    pitches: [
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 148, x: -1.2, z: 2.0, stance: "L" },
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 135, x: 0.3, z: 2.2, stance: "L" },
      { result: "H", resultText: "우전안타", stuff: "슬라이더", speedKmh: 138, x: 0.4, z: 2.1, stance: "L" },
    ],
  }),
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 0,
    awayScore: 0,
    outsBefore: 0,
    bases: { first: true, second: false, third: false },
    batter: { name: "김선빈", pcode: "78603", avg: ".288", todayLine: "2타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5], away: [...PRE5, "-"] },
    winRate: { away: 58, home: 42 },
    recentBefore: ["5회초 박재현 우전안타 출루"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "체인지업", speedKmh: 128, x: -1.4, z: 1.9, stance: "R" },
      { result: "H", resultText: "2루수 땅볼 아웃", stuff: "포심", speedKmh: 150, x: -0.2, z: 1.9, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 0,
    awayScore: 0,
    outsBefore: 1,
    bases: { first: true, second: false, third: false },
    batter: { name: "김도영", pcode: "52605", avg: ".265", todayLine: "1타수 0안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5], away: [...PRE5, "-"] },
    winRate: { away: 60, home: 40 },
    recentBefore: ["5회초 김선빈 2루수 땅볼 아웃"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 151, x: -1.5, z: 2.4, stance: "R" },
      { result: "H", resultText: "좌중간 2루타 · 1루 주자 박재현 홈인", stuff: "슬라이더", speedKmh: 141, x: 0.5, z: 2.3, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 1,
    bases: { first: false, second: true, third: false },
    batter: { name: "나성범", pcode: "62947", avg: ".312", todayLine: "2타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5], away: [...PRE5, 1] },
    winRate: { away: 66, home: 34 },
    recentBefore: ["5회초 김도영 좌중간 2루타, 1루 주자 박재현 홈인 (1-0)"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "커브", speedKmh: 122, x: 0.2, z: 1.4, stance: "R" },
      { result: "H", resultText: "중견수 뜬공 아웃", stuff: "슬라이더", speedKmh: 134, x: -0.3, z: 1.7, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 5,
    topBottom: "top",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 2,
    bases: { first: false, second: true, third: false },
    batter: { name: "카스트로", pcode: "56626", avg: ".274", todayLine: "1타수 0안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5], away: [...PRE5, 1] },
    winRate: { away: 68, home: 32 },
    recentBefore: ["5회초 나성범 중견수 뜬공 아웃"],
    pitches: [
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 152, x: 0.0, z: 2.0, stance: "R" },
      { result: "H", resultText: "2루수 땅볼 아웃 · 이닝 종료", stuff: "포심", speedKmh: 150, x: -0.2, z: 1.9, stance: "R" },
    ],
  }),

  // ── 5회말 (삼성) — 무득점 ──
  ...buildAtBat({
    inning: 5,
    topBottom: "bottom",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "구자욱", pcode: "62404", avg: ".329", todayLine: "2타수 1안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, "-"], away: [...PRE5, 1] },
    winRate: { away: 72, home: 28 },
    recentBefore: ["5회초 카스트로 2루수 땅볼 아웃 · 이닝 종료", "5회초 나성범 중견수 뜬공 아웃"],
    pitches: [],
  }),
  ...buildAtBat({
    inning: 5,
    topBottom: "bottom",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "이재현", pcode: "52415", avg: ".251", todayLine: "1타수 0안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, "-"], away: [...PRE5, 1] },
    winRate: { away: 74, home: 26 },
    recentBefore: ["5회말 구자욱 유격수 땅볼 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 133, x: 0.2, z: 2.0, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 148, x: 0.3, z: 2.6, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 5,
    topBottom: "bottom",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "강민호", pcode: "74540", avg: ".268", todayLine: "1타수 0안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, "-"], away: [...PRE5, 1] },
    winRate: { away: 76, home: 24 },
    recentBefore: ["5회말 이재현 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "1루수 땅볼 아웃 · 이닝 종료", stuff: "포심", speedKmh: 146, x: -0.2, z: 1.8, stance: "R" },
    ],
  }),

  // ── 6회초 (KIA, 6번 한준수부터) — 무득점(1-2-3) ──
  ...buildAtBat({
    inning: 6,
    topBottom: "top",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "한준수", pcode: "68646", avg: ".241", todayLine: "무안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0], away: [...PRE5, 1, "-"] },
    winRate: { away: 77, home: 23 },
    recentBefore: ["5회말 강민호 1루수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "H", resultText: "유격수 땅볼 아웃", stuff: "포심", speedKmh: 149, x: -0.3, z: 2.1, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 6,
    topBottom: "top",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "하주석", pcode: "62700", avg: ".256", todayLine: "무안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0], away: [...PRE5, 1, "-"] },
    winRate: { away: 78, home: 22 },
    recentBefore: ["6회초 한준수 유격수 땅볼 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 134, x: 0.1, z: 1.9, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "커브", speedKmh: 121, x: -0.2, z: 1.3, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 6,
    topBottom: "top",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "김태군", pcode: "78122", avg: ".223", todayLine: "무안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0], away: [...PRE5, 1, "-"] },
    winRate: { away: 79, home: 21 },
    recentBefore: ["6회초 하주석 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "좌익수 뜬공 아웃 · 이닝 종료", stuff: "체인지업", speedKmh: 129, x: 0.4, z: 2.0, stance: "R" },
    ],
  }),

  // ── 6회말 (삼성) — 디아즈 솔로 홈런 1점 ──
  ...buildAtBat({
    inning: 6,
    topBottom: "bottom",
    homeScore: 0,
    awayScore: 1,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "디아즈", pcode: "54400", avg: ".302", todayLine: "1타수 1안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, "-"], away: [...PRE5, 1, 0] },
    winRate: { away: 80, home: 20 },
    recentBefore: ["6회초 김태군 좌익수 뜬공 아웃 · 이닝 종료"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "체인지업", speedKmh: 130, x: -1.3, z: 1.7, stance: "R" },
      {
        result: "H",
        resultText: "좌측 담장 넘어가는 솔로 홈런 · 비거리 138m",
        stuff: "포심",
        speedKmh: 147,
        x: 0.2,
        z: 2.3,
        stance: "R",
      },
    ],
  }),
  ...buildAtBat({
    inning: 6,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 1,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "김성윤", pcode: "67449", avg: ".244", todayLine: "무안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0] },
    winRate: { away: 68, home: 32 },
    recentBefore: ["6회말 디아즈 솔로 홈런 · 비거리 138m (1-1)"],
    pitches: [
      { result: "H", resultText: "우익수 뜬공 아웃", stuff: "슬라이더", speedKmh: 136, x: 0.5, z: 2.2, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 6,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 1,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "김성윤", pcode: "67449", avg: ".219", todayLine: "무안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0] },
    winRate: { away: 70, home: 30 },
    recentBefore: ["6회말 김성윤 우익수 뜬공 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 137, x: -0.1, z: 1.6, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "슬라이더", speedKmh: 132, x: 0.2, z: 1.4, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 6,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 1,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "원태인", pcode: "69446", avg: ".087", todayLine: "무안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0] },
    winRate: { away: 73, home: 27 },
    recentBefore: ["6회말 김성윤 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "3루수 땅볼 아웃 · 이닝 종료", stuff: "체인지업", speedKmh: 128, x: -0.3, z: 1.9, stance: "R" },
    ],
  }),

  // ── 7회초 (KIA, 9번 김호령부터 만루까지 채운 뒤 김도영 만루홈런) — 4점 ──
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 1,
    awayScore: 1,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "김호령", pcode: "65653", avg: ".241", todayLine: "무안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0, "-"] },
    winRate: { away: 75, home: 25 },
    recentBefore: ["6회말 원태인 3루수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "H", resultText: "우전 안타", stuff: "슬라이더", speedKmh: 135, x: 0.1, z: 1.8, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 1,
    awayScore: 1,
    outsBefore: 0,
    bases: { first: true, second: false, third: false },
    batter: { name: "박재현", pcode: "55636", avg: ".312", todayLine: "2타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0, "-"] },
    winRate: { away: 78, home: 22 },
    recentBefore: ["7회초 김호령 우전 안타"],
    pitches: [
      { result: "H", resultText: "우전 안타 · 김호령 2루 진루", stuff: "포심", speedKmh: 150, x: 0.2, z: 2.2, stance: "L" },
    ],
  }),
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 1,
    awayScore: 1,
    outsBefore: 0,
    bases: { first: true, second: true, third: false },
    batter: { name: "김선빈", pcode: "78603", avg: ".500", todayLine: "1타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0, "-"] },
    winRate: { away: 82, home: 18 },
    recentBefore: ["7회초 박재현 우전 안타, 김호령 2루 진루 · 만루 위기"],
    pitches: [
      { result: "B", resultText: "볼넷 · 만루", stuff: "포심", speedKmh: 151, x: -1.6, z: 2.6, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 1,
    awayScore: 1,
    outsBefore: 0,
    bases: { first: true, second: true, third: true },
    batter: { name: "김도영", pcode: "52605", avg: ".265", todayLine: "1타수 0안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0, "-"] },
    winRate: { away: 85, home: 15 },
    recentBefore: ["7회초 김선빈 볼넷 · 1사 없이 만루"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "슬라이더", speedKmh: 133, x: -1.4, z: 1.9, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 138, x: -0.1, z: 1.5, stance: "R" },
      {
        result: "H",
        resultText: "만루 홈런! 비거리 128m",
        stuff: "포심",
        speedKmh: 150,
        x: 0.1,
        z: 2.3,
        stance: "R",
      },
    ],
  }),
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 1,
    awayScore: 5,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "나성범", pcode: "62947", avg: ".312", todayLine: "2타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0, 4] },
    winRate: { away: 94, home: 6 },
    recentBefore: ["7회초 김도영 만루 홈런! 비거리 128m (5-1)"],
    pitches: [
      { result: "H", resultText: "중견수 뜬공 아웃", stuff: "포심", speedKmh: 150, x: 0.2, z: 2.2, stance: "L" },
    ],
  }),
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 1,
    awayScore: 5,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "카스트로", pcode: "56626", avg: ".274", todayLine: "2타수 0안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0, 4] },
    winRate: { away: 95, home: 5 },
    recentBefore: ["7회초 나성범 중견수 뜬공 아웃"],
    pitches: [
      { result: "H", resultText: "3루수 땅볼 아웃", stuff: "슬라이더", speedKmh: 137, x: -0.2, z: 2.0, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 7,
    topBottom: "top",
    homeScore: 1,
    awayScore: 5,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "한준수", pcode: "68646", avg: ".223", todayLine: "무안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1], away: [...PRE5, 1, 0, 4] },
    winRate: { away: 96, home: 4 },
    recentBefore: ["7회초 카스트로 3루수 땅볼 아웃"],
    pitches: [
      { result: "H", resultText: "좌익수 뜬공 아웃 · 이닝 종료", stuff: "체인지업", speedKmh: 129, x: 0.4, z: 2.0, stance: "R" },
    ],
  }),

  // ── 7회말 (삼성) — 무득점 ──
  ...buildAtBat({
    inning: 7,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 5,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "김지찬", pcode: "50458", avg: ".250", todayLine: "1타수 1안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, "-"], away: [...PRE5, 1, 0, 4] },
    winRate: { away: 96, home: 4 },
    recentBefore: ["7회초 한준수 좌익수 뜬공 아웃 · 이닝 종료"],
    pitches: [
      { result: "H", resultText: "중견수 뜬공 아웃", stuff: "체인지업", speedKmh: 127, x: 0.3, z: 2.1, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 7,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 5,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "김영웅", pcode: "52430", avg: ".000", todayLine: "1타수 0안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, "-"], away: [...PRE5, 1, 0, 4] },
    winRate: { away: 97, home: 3 },
    recentBefore: ["7회말 김지찬 중견수 뜬공 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 136, x: -0.1, z: 1.5, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "포심", speedKmh: 149, x: 0.0, z: 2.6, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 7,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 5,
    outsBefore: 2,
    bases: { first: false, second: false, third: false },
    batter: { name: "구자욱", pcode: "62404", avg: ".329", todayLine: "3타수 2안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, "-"], away: [...PRE5, 1, 0, 4] },
    winRate: { away: 97, home: 3 },
    recentBefore: ["7회말 김영웅 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "유격수 땅볼 아웃 · 이닝 종료", stuff: "슬라이더", speedKmh: 138, x: -0.2, z: 2.0, stance: "R" },
    ],
  }),

  // ── 8회초 (KIA, 7번 하주석부터 연속 안타로 4점) ──
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 1,
    awayScore: 5,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "하주석", pcode: "62700", avg: ".256", todayLine: "무안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0], away: [...PRE5, 1, 0, 4, "-"] },
    winRate: { away: 97, home: 3 },
    recentBefore: ["7회말 구자욱 유격수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 150, x: -1.4, z: 2.5, stance: "R" },
      { result: "H", resultText: "우전 안타", stuff: "슬라이더", speedKmh: 134, x: 0.4, z: 2.1, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 1,
    awayScore: 6,
    outsBefore: 0,
    bases: { first: false, second: false, third: true },
    batter: { name: "김태군", pcode: "78122", avg: ".274", todayLine: "2타수 0안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0], away: [...PRE5, 1, 0, 4, 1] },
    winRate: { away: 97, home: 3 },
    recentBefore: ["8회초 하주석 우전 안타 · 우중간 3루타로 득점 (6-1)"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 136, x: 0.1, z: 1.8, stance: "R" },
      { result: "H", resultText: "우중간 3루타", stuff: "포심", speedKmh: 152, x: 0.0, z: 2.7, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 1,
    awayScore: 7,
    outsBefore: 0,
    bases: { first: true, second: false, third: false },
    batter: { name: "김호령", pcode: "65653", avg: ".241", todayLine: "무안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0], away: [...PRE5, 1, 0, 4, 2] },
    winRate: { away: 98, home: 2 },
    recentBefore: ["8회초 김태군 우중간 3루타 (7-1)"],
    pitches: [
      { result: "H", resultText: "좌전 안타 · 김태군 홈인", stuff: "체인지업", speedKmh: 129, x: 0.5, z: 2.0, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 1,
    awayScore: 8,
    outsBefore: 0,
    bases: { first: false, second: true, third: false },
    batter: { name: "박재현", pcode: "55636", avg: ".312", todayLine: "3타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0], away: [...PRE5, 1, 0, 4, 3] },
    winRate: { away: 98, home: 2 },
    recentBefore: ["8회초 김호령 좌전 안타 (8-1)"],
    pitches: [
      { result: "H", resultText: "좌중간 2루타 · 김호령 홈인", stuff: "포심", speedKmh: 148, x: -0.3, z: 1.9, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 1,
    awayScore: 9,
    outsBefore: 0,
    bases: { first: true, second: false, third: false },
    batter: { name: "김선빈", pcode: "78603", avg: ".500", todayLine: "2타수 2안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0], away: [...PRE5, 1, 0, 4, 4] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["8회초 박재현 좌중간 2루타 · 박재현 홈인 (9-1)"],
    pitches: [
      { result: "H", resultText: "우전 안타", stuff: "슬라이더", speedKmh: 136, x: 0.1, z: 1.8, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 1,
    awayScore: 9,
    outsBefore: 1,
    bases: { first: true, second: false, third: false },
    batter: { name: "김도영", pcode: "52605", avg: ".333", todayLine: "2타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0], away: [...PRE5, 1, 0, 4, 4] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["8회초 김선빈 우전 안타"],
    pitches: [
      { result: "H", resultText: "중견수 뜬공 아웃", stuff: "포심", speedKmh: 150, x: 0.2, z: 2.2, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 8,
    topBottom: "top",
    homeScore: 1,
    awayScore: 9,
    outsBefore: 2,
    bases: { first: true, second: false, third: false },
    batter: { name: "나성범", pcode: "62947", avg: ".312", todayLine: "2타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0], away: [...PRE5, 1, 0, 4, 4] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["8회초 김도영 중견수 뜬공 아웃"],
    pitches: [
      { result: "H", resultText: "3루수 땅볼 아웃 · 이닝 종료", stuff: "슬라이더", speedKmh: 137, x: -0.2, z: 2.0, stance: "R" },
    ],
  }),

  // ── 8회말 (삼성) — 무득점 ──
  ...buildAtBat({
    inning: 8,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 9,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "이재현", pcode: "52415", avg: ".251", todayLine: "1타수 0안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, 0, "-"], away: [...PRE5, 1, 0, 4, 4] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["8회초 나성범 3루수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "포크", speedKmh: 138, x: -0.1, z: 1.6, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "슬라이더", speedKmh: 135, x: 0.2, z: 1.4, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 8,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 9,
    outsBefore: 1,
    bases: { first: false, second: false, third: false },
    batter: { name: "강민호", pcode: "74540", avg: ".268", todayLine: "1타수 0안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, 0, "-"], away: [...PRE5, 1, 0, 4, 4] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["8회말 이재현 루킹 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "유격수 병살타 · 이닝 종료", stuff: "포심", speedKmh: 147, x: -0.1, z: 2.1, stance: "R" },
    ],
  }),

  // ── 9회초 (KIA, 6번 한준수부터) — 1점 ──
  ...buildAtBat({
    inning: 9,
    topBottom: "top",
    homeScore: 1,
    awayScore: 9,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "한준수", pcode: "68646", avg: ".223", todayLine: "1타수 0안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0, 0], away: [...PRE5, 1, 0, 4, 4, "-"] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["8회말 강민호 유격수 병살타로 이닝 종료"],
    pitches: [
      { result: "H", resultText: "중견수 뜬공 아웃", stuff: "포심", speedKmh: 149, x: 0.2, z: 2.2, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 9,
    topBottom: "top",
    homeScore: 1,
    awayScore: 9,
    outsBefore: 0,
    bases: { first: true, second: false, third: false },
    batter: { name: "하주석", pcode: "62700", avg: ".256", todayLine: "무안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0, 0], away: [...PRE5, 1, 0, 4, 4, "-"] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["9회초 한준수 중견수 뜬공 아웃"],
    pitches: [
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 135, x: 0.1, z: 1.8, stance: "R" },
      { result: "T", resultText: "루킹", stuff: "커브", speedKmh: 122, x: -0.2, z: 1.3, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 9,
    topBottom: "top",
    homeScore: 1,
    awayScore: 9,
    outsBefore: 1,
    bases: { first: true, second: false, third: false },
    batter: { name: "김태군", pcode: "78122", avg: ".274", todayLine: "3타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0, 0], away: [...PRE5, 1, 0, 4, 4, "-"] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["9회초 하주석 헛스윙 삼진 아웃"],
    pitches: [
      { result: "H", resultText: "좌중간 2루타 · 한준수 홈인", stuff: "체인지업", speedKmh: 128, x: -0.3, z: 1.9, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 9,
    topBottom: "top",
    homeScore: 1,
    awayScore: 10,
    outsBefore: 1,
    bases: { first: false, second: true, third: false },
    batter: { name: "김호령", pcode: "65653", avg: ".241", todayLine: "1타수 1안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0, 0], away: [...PRE5, 1, 0, 4, 4, 1] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["9회초 김태군 좌중간 2루타, 한준수 홈인 (10-1)"],
    pitches: [
      { result: "H", resultText: "유격수 땅볼 아웃", stuff: "슬라이더", speedKmh: 136, x: 0.4, z: 2.1, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 9,
    topBottom: "top",
    homeScore: 1,
    awayScore: 10,
    outsBefore: 2,
    bases: { first: false, second: true, third: false },
    batter: { name: "박재현", pcode: "55636", avg: ".312", todayLine: "4타수 2안타" },
    pitcher: PITCHER_HOME,
    inningLine: { home: [...PRE5, 0, 1, 0, 0], away: [...PRE5, 1, 0, 4, 4, 1] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["9회초 김호령 유격수 땅볼 아웃"],
    pitches: [
      { result: "H", resultText: "3루수 땅볼 아웃 · 이닝 종료", stuff: "포심", speedKmh: 150, x: -0.3, z: 1.9, stance: "R" },
    ],
  }),

  // ── 9회말 (삼성, 마지막 공격) — 1점, 2사까지 ──
  ...buildAtBat({
    inning: 9,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 10,
    outsBefore: 0,
    bases: { first: false, second: false, third: false },
    batter: { name: "김성윤", pcode: "67449", avg: ".244", todayLine: "무안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, 0, 0, "-"], away: [...PRE5, 1, 0, 4, 4, 1] },
    winRate: { away: 99, home: 1 },
    recentBefore: ["9회초 박재현 3루수 땅볼 아웃 · 이닝 종료"],
    pitches: [
      { result: "H", resultText: "좌전 안타", stuff: "포크", speedKmh: 137, x: 0.3, z: 2.0, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 9,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 10,
    outsBefore: 0,
    bases: { first: true, second: false, third: false },
    batter: { name: "김성윤", pcode: "67449", avg: ".219", todayLine: "무안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, 0, 0, "-"], away: [...PRE5, 1, 0, 4, 4, 1] },
    winRate: { away: 96, home: 4 },
    recentBefore: ["9회말 김성윤 좌전 안타"],
    pitches: [
      {
        result: "H",
        resultText: "희생번트 · 주자 2루 진루, 타자주자 아웃",
        stuff: "체인지업",
        speedKmh: 127,
        x: -0.1,
        z: 1.6,
        stance: "R",
      },
    ],
  }),
  ...buildAtBat({
    inning: 9,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 10,
    outsBefore: 1,
    bases: { first: false, second: true, third: false },
    batter: { name: "원태인", pcode: "69446", avg: ".087", todayLine: "무안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, 0, 0, "-"], away: [...PRE5, 1, 0, 4, 4, 1] },
    winRate: { away: 97, home: 3 },
    recentBefore: ["9회말 김성윤 희생번트, 주자 2루 진루"],
    pitches: [
      { result: "H", resultText: "우익수 뜬공 아웃", stuff: "슬라이더", speedKmh: 136, x: 0.4, z: 2.1, stance: "R" },
    ],
  }),
  ...buildAtBat({
    inning: 9,
    topBottom: "bottom",
    homeScore: 1,
    awayScore: 10,
    outsBefore: 2,
    bases: { first: false, second: true, third: false },
    batter: { name: "김지찬", pcode: "50458", avg: ".250", todayLine: "2타수 2안타" },
    pitcher: PITCHER_AWAY,
    inningLine: { home: [...PRE5, 0, 1, 0, 0, "-"], away: [...PRE5, 1, 0, 4, 4, 1] },
    winRate: { away: 98, home: 2 },
    recentBefore: ["9회말 원태인 우익수 뜬공 아웃", "9회말 김성윤 희생번트, 주자 2루 진루"],
    pitches: [
      { result: "B", resultText: "볼", stuff: "포심", speedKmh: 150, x: -1.4, z: 2.4, stance: "R" },
      { result: "S", resultText: "헛스윙", stuff: "슬라이더", speedKmh: 137, x: 0.2, z: 1.9, stance: "R" },
      { result: "H", resultText: "2루타 · 2루 주자 홈인", stuff: "커브", speedKmh: 120, x: 0.1, z: 1.7, stance: "R" },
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
    awayStarter: "양현종",
    winPitcher: null,
    losePitcher: null,
    homeRheb: { r: frame.homeScore, h: 6, e: 1, b: 2 },
    awayRheb: { r: frame.awayScore, h: 15, e: 0, b: 4 },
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
    awayStarter: "양현종",
    winPitcher: "양현종",
    losePitcher: "원태인",
    homeScore: 2,
    awayScore: 11,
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
      "승리투수: 양현종",
      "패전투수: 원태인",
      "결승타: 김도영",
      "7회초 김도영 만루 홈런 · 비거리 128m (5-1)",
      "3구 볼", // SIMPLE_COUNT_RE 필터링 데모용
      "5회초 박재현 우전안타 출루",
    ],
    inningPlays: INNING_PLAYS,
    inningLine: {
      home: ["0", "0", "0", "0", "0", "1", "0", "0", "1"],
      away: ["0", "0", "0", "0", "1", "0", "4", "4", "1"],
    },
    currentAtBatPitches: [],
    lineups: null,
    currentBatterPcode: null,
    winRate: null,
    homeRheb: { r: 2, h: 7, e: 1, b: 2 },
    awayRheb: { r: 11, h: 16, e: 0, b: 6 },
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
    awayStarter: "양현종",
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
    inningPlays: [],
    inningLine: { home: [], away: [] },
    currentAtBatPitches: [],
    lineups: null,
    currentBatterPcode: null,
    winRate: null,
    homeRheb: null,
    awayRheb: null,
  };
}
