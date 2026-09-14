// kbo-cli(src/api.ts) 의 fetch+normalize 를 서버 전용(Next.js route handler)으로 이식.
// 브라우저에서 직접 호출하면 CORS 로 막히므로 반드시 이 모듈은 서버(app/api/*)에서만 import.
import "server-only";
import type {
  BatterStats,
  CurrentGameState,
  GameStatus,
  InningPlayGroup,
  LineupPlayer,
  LineupSlot,
  MetricOption,
  NormalizedGame,
  PitchMark,
  PitcherStats,
  PtsPitch,
  RHEB,
  ScheduleGame,
  TextRelay,
  TextRelayData,
} from "./types";

const BASE = "https://api-gw.sports.naver.com";
const UA = "kbo-web-prototype/0.1 (+personal project; prototype)";

class HttpError extends Error {
  constructor(status: number, path: string, body: string) {
    super(`HTTP ${status} ${path}: ${body.slice(0, 120)}`);
  }
}

async function getJson<T>(path: string, timeoutMs = 5000): Promise<T> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(`${BASE}${path}`, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: ctl.signal,
      cache: "no-store",
    });
    const text = await res.text();
    if (!res.ok) throw new HttpError(res.status, path, text);
    const json = JSON.parse(text) as { success: boolean; result: T };
    if (!json.success) throw new HttpError(res.status, path, text);
    return json.result;
  } finally {
    clearTimeout(t);
  }
}

// 짧은 TTL 인메모리 캐시 + in-flight dedupe. 여러 방문자가 동시에 폴링해도
// 서버(단일 프로세스) 당 네이버 요청은 TTL 주기로만 나간다. 인스턴스가 여러
// 개로 스케일아웃되면 인스턴스별로 따로 캐시되므로, 그 이상은 Redis 등 공유
// 캐시가 필요 — 프로토타입 스코프에선 생략.
const CACHE_TTL_MS = 3000;
const jsonCache = new Map<string, { expires: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();

async function getJsonCached<T>(path: string, timeoutMs = 5000): Promise<T> {
  const now = Date.now();
  const cached = jsonCache.get(path);
  if (cached && cached.expires > now) return cached.value as T;

  const pending = inflight.get(path) as Promise<T> | undefined;
  if (pending) return pending;

  const promise = getJson<T>(path, timeoutMs)
    .then((value) => {
      jsonCache.set(path, { expires: Date.now() + CACHE_TTL_MS, value });
      return value;
    })
    .finally(() => inflight.delete(path));
  inflight.set(path, promise);
  return promise;
}

export function isPlayable(status: GameStatus): boolean {
  return (
    status === "STARTED" ||
    status === "BEFORE" ||
    status === "READY" ||
    status === "RESULT" ||
    status === "SUSPENDED"
  );
}

export async function fetchSchedule(date: string): Promise<ScheduleGame[]> {
  // date= 단일 파라미터는 무공지 폐기됨 — fromDate/toDate 로 조회 (kbo-cli 와 동일 이슈).
  const data = await getJsonCached<{ games: ScheduleGame[] }>(
    `/schedule/games?upperCategoryId=kbaseball&fromDate=${date}&toDate=${date}`
  );
  return data.games.filter((g) => g.categoryId === "kbo" && g.homeTeamName && g.awayTeamName);
}

// /schedule/games(목록) 응답은 stadium·선발투수·날씨 등이 비어있다 - 단일 게임
// 엔드포인트로 보강해야 한다(kbo-cli의 fetchGameBasic 이식, README에는 문서화 안 된
// 엔드포인트라 처음엔 이 프로토타입에서 빠뜨렸었다).
export async function fetchGameBasic(gameId: string): Promise<ScheduleGame> {
  const data = await getJson<{ game: ScheduleGame }>(`/schedule/games/${gameId}`);
  return data.game;
}

export async function fetchRelay(gameId: string): Promise<TextRelayData | null> {
  const data = await getJsonCached<{ textRelayData: TextRelayData | null }>(
    `/schedule/games/${gameId}/relay`
  );
  return data.textRelayData;
}

function findPlayer(...lineups: LineupPlayer[][]): (pcode: string) => LineupPlayer | null {
  return (pcode: string) => {
    for (const list of lineups) {
      const hit = list.find((p) => p.pcode === pcode);
      if (hit) return hit;
    }
    return null;
  };
}

function fmtAvg(n: number | undefined | null): string | null {
  if (n == null || Number.isNaN(n)) return null;
  const s = n.toFixed(3);
  return s.startsWith("0.") ? s.slice(1) : s;
}

function buildBatterStats(p: LineupPlayer | null): BatterStats | null {
  if (!p) return null;
  const parts: string[] = [];
  if (p.ab != null) parts.push(`${p.ab}타수`);
  if (p.hit) parts.push(`${p.hit}안타`);
  if (p.hr) parts.push(`${p.hr}홈런`);
  if (p.rbi) parts.push(`${p.rbi}타점`);
  if (p.bb) parts.push(`${p.bb}볼넷`);
  if (p.so) parts.push(`${p.so}삼진`);
  return {
    name: p.name,
    pcode: p.pcode,
    seasonAvg: fmtAvg(p.seasonHra),
    todayLine: parts.length > 0 ? parts.join(" ") : null,
  };
}

function buildPitcherStats(p: LineupPlayer | null): PitcherStats | null {
  if (!p) return null;
  const parts: string[] = [];
  if (p.inn) parts.push(`${p.inn}이닝`);
  if (p.er != null) parts.push(`${p.er}자책`);
  if (p.kk) parts.push(`${p.kk}K`);
  return {
    name: p.name,
    pcode: p.pcode,
    seasonEra: p.seasonEra?.trim() ? p.seasonEra : null,
    todayLine: parts.length > 0 ? parts.join(" ") : null,
  };
}

const SENTINEL_RE = /^=+$/;

function relaysNewestFirst(relay: TextRelayData): TextRelay[] {
  return [...relay.textRelays].sort((a, b) => (b.no ?? 0) - (a.no ?? 0));
}

function collectRecentPlays(relay: TextRelayData, max = 30): string[] {
  const plays: { seq: number; text: string }[] = [];
  for (const ab of relay.textRelays) {
    for (const opt of ab.textOptions) {
      const txt = (opt.text ?? "").trim();
      if (!txt || SENTINEL_RE.test(txt)) continue;
      plays.push({ seq: opt.seqno ?? 0, text: txt });
    }
  }
  plays.sort((a, b) => b.seq - a.seq);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of plays) {
    if (seen.has(p.text)) continue;
    seen.add(p.text);
    out.push(p.text);
    if (out.length >= max) break;
  }
  return out;
}

// 이닝별 중계 — textRelays 를 (이닝, 초/말) 단위로 묶는다. relaysNewestFirst()와 달리
// 여기서는 오래된 순(no 오름차순)으로 정렬해서 "그 이닝에 실제로 있었던 순서"대로 보여준다.
function collectInningPlays(relay: TextRelayData): InningPlayGroup[] {
  const groups = new Map<string, InningPlayGroup>();
  const sorted = [...relay.textRelays].sort((a, b) => (a.no ?? 0) - (b.no ?? 0));
  for (const tr of sorted) {
    const topBottom: "top" | "bottom" = tr.homeOrAway === "0" ? "top" : "bottom";
    const key = `${tr.inn}-${topBottom}`;
    let group = groups.get(key);
    if (!group) {
      group = { inning: tr.inn, topBottom, texts: [] };
      groups.set(key, group);
    }
    for (const opt of tr.textOptions) {
      const txt = (opt.text ?? "").trim();
      if (!txt || SENTINEL_RE.test(txt)) continue;
      group.texts.push(txt);
    }
  }
  return [...groups.values()].sort((a, b) =>
    a.inning !== b.inning ? a.inning - b.inning : a.topBottom === b.topBottom ? 0 : a.topBottom === "top" ? -1 : 1
  );
}

// PTS 운동학으로 플레이트 통과 높이(ft)를 계산. crossPlateY 평면 도달 시각 t 를
// y(t)=y0+vy0·t+ay·t²/2 에서 구해 z(t) 를 평가한다. 데이터 결손/비물리 값은 null.
function plateZ(p: PtsPitch): number | null {
  const { y0, vy0, ay, z0, vz0, az, crossPlateY } = p;
  if (y0 == null || vy0 == null || ay == null || z0 == null || vz0 == null || az == null)
    return null;
  const targetY = crossPlateY ?? 1.417;
  const disc = vy0 * vy0 - 2 * ay * (y0 - targetY);
  if (!(disc >= 0)) return null;
  const t = ay !== 0 ? (-vy0 - Math.sqrt(disc)) / ay : (targetY - y0) / vy0;
  if (!Number.isFinite(t) || t <= 0) return null;
  const z = z0 + vz0 * t + (az * t * t) / 2;
  return Number.isFinite(z) ? z : null;
}

const DEFAULT_SZ = { top: 3.4, bottom: 1.6 } as const;

// 현재(최신) 타석의 투구들. type===1 textOptions 와 ptsOptions 를 pitchNum↔ballcount 로 조인.
function parseCurrentAtBat(relay: TextRelayData): PitchMark[] {
  for (const tr of relaysNewestFirst(relay)) {
    const pitchOpts = tr.textOptions.filter((o) => o.type === 1 && o.pitchNum != null);
    if (pitchOpts.length === 0) continue;
    const pts = new Map<number, PtsPitch>();
    for (const p of tr.ptsOptions ?? []) {
      if (p.ballcount != null) pts.set(p.ballcount, p);
    }
    const marks: PitchMark[] = pitchOpts.map((o) => {
      const p = pts.get(o.pitchNum!);
      const speed = Number(o.speed);
      const topSz = p?.topSz && p.topSz > 0 ? p.topSz : DEFAULT_SZ.top;
      const bottomSz = p?.bottomSz && p.bottomSz > 0 ? p.bottomSz : DEFAULT_SZ.bottom;
      return {
        num: o.pitchNum!,
        result: (o.pitchResult ?? "").trim(),
        resultText: (o.text ?? "").trim().replace(/^\d+구\s*/, ""),
        stuff: typeof o.stuff === "string" && o.stuff.trim() ? o.stuff.trim() : null,
        speedKmh: Number.isFinite(speed) && speed > 0 ? speed : null,
        x: p?.crossPlateX ?? null,
        z: p ? plateZ(p) : null,
        topSz,
        bottomSz,
        stance: p?.stance ?? null,
      };
    });
    marks.sort((a, b) => a.num - b.num);
    return marks;
  }
  return [];
}

// 타순표. 교체로 같은 batOrder 가 중복되면 seqno 최대(=현재 투입 선수)만 남긴다.
function buildLineupSlots(batters: LineupPlayer[]): LineupSlot[] {
  const byOrder = new Map<number, LineupPlayer>();
  for (const p of batters) {
    if (p.batOrder == null || p.batOrder < 1) continue;
    const cur = byOrder.get(p.batOrder);
    if (!cur || (p.seqno ?? 0) > (cur.seqno ?? 0)) byOrder.set(p.batOrder, p);
  }
  return [...byOrder.entries()]
    .sort(([a], [b]) => a - b)
    .map(([batOrder, p]) => ({
      batOrder,
      pos: (p.posName ?? "").slice(0, 1) || "-",
      name: p.name,
      pcode: p.pcode,
      todayAvg: p.pa != null && p.pa > 0 ? fmtAvg(p.todayHra) : null,
      hitAb: p.ab != null ? `${p.hit ?? 0}-${p.ab}` : null,
    }));
}

function buildLineups(relay: TextRelayData): NormalizedGame["lineups"] {
  const home = buildLineupSlots(relay.homeLineup?.batter ?? []);
  const away = buildLineupSlots(relay.awayLineup?.batter ?? []);
  if (home.length === 0 && away.length === 0) return null;
  return { home, away };
}

// 승리 확률. 최신 relay 의 metricOption 은 0/0 sentinel 일 수 있어 비0 첫 항목을 찾고,
// 없으면 lastValidMetricOption 폴백. 그것도 0/0 이면 null (경기 초반/미제공).
function pickWinRate(relay: TextRelayData): { home: number; away: number } | null {
  const read = (m: MetricOption | undefined): { home: number; away: number } | null => {
    if (!m) return null;
    const home = Number(m.homeTeamWinRate);
    const away = Number(m.awayTeamWinRate);
    if (!Number.isFinite(home) || !Number.isFinite(away) || home + away <= 0) return null;
    return { home, away };
  };
  for (const tr of relaysNewestFirst(relay)) {
    const v = read(tr.metricOption);
    if (v) return v;
  }
  return read(relay.lastValidMetricOption);
}

function parseRheb(arr: number[] | null | undefined): RHEB | null {
  if (!arr || arr.length < 4) return null;
  return { r: arr[0]!, h: arr[1]!, e: arr[2]!, b: arr[3]! };
}

export function normalize(schedule: ScheduleGame, relay: TextRelayData | null): NormalizedGame {
  const base = {
    gameId: schedule.gameId,
    homeTeamName: schedule.homeTeamName,
    awayTeamName: schedule.awayTeamName,
    status: schedule.statusCode,
    fetchedAt: Date.now(),
    gameDateTime: schedule.gameDateTime,
    stadium: schedule.stadium ?? null,
    weather: schedule.weatherInfo?.weather ?? null,
    broadChannel: schedule.broadChannel ?? null,
    homeTeamEmblemUrl: schedule.homeTeamEmblemUrl ?? null,
    awayTeamEmblemUrl: schedule.awayTeamEmblemUrl ?? null,
    winner: schedule.winner ?? null,
    homeStarter: schedule.homeStarterName ?? null,
    awayStarter: schedule.awayStarterName ?? null,
    winPitcher: schedule.winPitcherName ?? null,
    losePitcher: schedule.losePitcherName ?? null,
    homeRheb: parseRheb(schedule.homeTeamRheb),
    awayRheb: parseRheb(schedule.awayTeamRheb),
  };

  if (!relay) {
    return {
      ...base,
      homeScore: Number(schedule.homeTeamScore ?? 0),
      awayScore: Number(schedule.awayTeamScore ?? 0),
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
    };
  }

  const cs: CurrentGameState = relay.currentGameState;
  const awayBatting = relay.homeOrAway === "0";
  const findBatter = awayBatting
    ? findPlayer(relay.awayLineup.batter, relay.awayEntry.batter)
    : findPlayer(relay.homeLineup.batter, relay.homeEntry.batter);
  const findPitcher = awayBatting
    ? findPlayer(relay.homeLineup.pitcher, relay.homeEntry.pitcher)
    : findPlayer(relay.awayLineup.pitcher, relay.awayEntry.pitcher);

  const inningLineHome: string[] = [];
  const inningLineAway: string[] = [];
  const maxInning = Math.max(
    ...Object.keys(relay.inningScore?.home ?? {}).map(Number),
    ...Object.keys(relay.inningScore?.away ?? {}).map(Number),
    1
  );
  for (let i = 1; i <= maxInning; i++) {
    inningLineHome.push(relay.inningScore?.home?.[String(i)] ?? "-");
    inningLineAway.push(relay.inningScore?.away?.[String(i)] ?? "-");
  }

  return {
    ...base,
    homeScore: Number(cs.homeScore ?? 0),
    awayScore: Number(cs.awayScore ?? 0),
    inning: relay.inn ?? 1,
    topBottom: awayBatting ? "top" : "bottom",
    ball: Number(cs.ball ?? 0),
    strike: Number(cs.strike ?? 0),
    out: Number(cs.out ?? 0),
    bases: {
      first: cs.base1 !== "0" && cs.base1 !== "",
      second: cs.base2 !== "0" && cs.base2 !== "",
      third: cs.base3 !== "0" && cs.base3 !== "",
    },
    batterStats: buildBatterStats(findBatter(cs.batter)),
    pitcherStats: buildPitcherStats(findPitcher(cs.pitcher)),
    recentPlays: collectRecentPlays(relay),
    inningPlays: collectInningPlays(relay),
    inningLine: { home: inningLineHome, away: inningLineAway },
    currentAtBatPitches: parseCurrentAtBat(relay),
    lineups: buildLineups(relay),
    currentBatterPcode: cs.batter?.trim() ? cs.batter : null,
    winRate: pickWinRate(relay),
  };
}

export function todayDate(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}
