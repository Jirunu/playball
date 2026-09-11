/**
 * @file 네이버 응답 → RelaySnapshot 정규화
 * @description 프로토타입 `ai/kbo-web-prototype/lib/kbo/api.ts` 의 `normalize` 와 헬퍼들을
 * 그대로 옮겼다. 프레임워크 의존이 없는 순수 함수라 로직은 손대지 않았고, 바뀐 것은
 * `fetchedAt` 이 숫자(`Date.now()`)에서 `Date` 가 된 것 하나다.
 *
 * 🔴 **입력을 변형하지 않는다.** 이 함수들이 받는 객체는 어댑터의 3초 캐시가 들고 있는
 * 바로 그 객체이고 **동시 요청들이 공유한다.** 제자리 정렬을 하면 캐시 원본이 오염돼
 * 다른 사용자가 망가진 값을 본다. 정렬이 필요한 자리마다 `[...arr]` 로 복사한다.
 */

import type {
  BatterStats,
  InningPlayGroup,
  LineupSlot,
  PitchMark,
  PitcherStats,
  RelaySnapshot,
  Rheb,
} from '../kbo-relay.port';
import type {
  NaverCurrentGameState,
  NaverLineupPlayer,
  NaverMetricOption,
  NaverPtsPitch,
  NaverScheduleGame,
  NaverTextRelay,
  NaverTextRelayData,
} from './naver-wire.types';

/** 중계 텍스트에 섞여 오는 구분선(`====`). 화면에 쓸모가 없어 버린다. */
const SEPARATOR_RE = /^=+$/;

/** 최근 플레이로 실어 보낼 최대 줄 수. */
const RECENT_PLAYS_MAX = 30;

/** PTS 가 스트라이크존을 주지 않을 때 쓰는 기본값 (피트). */
const DEFAULT_STRIKE_ZONE = { top: 3.4, bottom: 1.6 } as const;

/**
 * 일정과 중계를 합쳐 스냅샷을 만든다.
 *
 * **`relay` 가 `null` 이어도 스냅샷을 만든다** — 경기 전에는 중계가 아직 없고, 그때도
 * 화면이 스코어보드를 그릴 수 있어야 한다. 중계 유래 필드는 빈 배열·`null` 이 된다.
 */
export function normalize(
  schedule: NaverScheduleGame,
  relay: NaverTextRelayData | null,
  fetchedAt: Date,
): RelaySnapshot {
  const base = {
    gameId: schedule.gameId,
    status: schedule.statusCode,
    fetchedAt,
    homeTeamName: schedule.homeTeamName,
    awayTeamName: schedule.awayTeamName,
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
      topBottom: 'top',
      ball: 0,
      strike: 0,
      out: 0,
      bases: { first: false, second: false, third: false },
      batterStats: null,
      pitcherStats: null,
      currentBatterPcode: null,
      recentPlays: [],
      inningPlays: [],
      inningLine: { home: [], away: [] },
      currentAtBatPitches: [],
      lineups: null,
      winRate: null,
    };
  }

  const state: NaverCurrentGameState = relay.currentGameState;
  // homeOrAway === '0' 이면 원정 공격 = 초.
  const awayBatting = relay.homeOrAway === '0';
  const findBatter = awayBatting
    ? findPlayer(relay.awayLineup.batter, relay.awayEntry.batter)
    : findPlayer(relay.homeLineup.batter, relay.homeEntry.batter);
  const findPitcher = awayBatting
    ? findPlayer(relay.homeLineup.pitcher, relay.homeEntry.pitcher)
    : findPlayer(relay.awayLineup.pitcher, relay.awayEntry.pitcher);

  return {
    ...base,
    homeScore: Number(state.homeScore ?? 0),
    awayScore: Number(state.awayScore ?? 0),
    inning: relay.inn ?? 1,
    topBottom: awayBatting ? 'top' : 'bottom',
    ball: Number(state.ball ?? 0),
    strike: Number(state.strike ?? 0),
    out: Number(state.out ?? 0),
    bases: {
      first: isOccupied(state.base1),
      second: isOccupied(state.base2),
      third: isOccupied(state.base3),
    },
    batterStats: buildBatterStats(findBatter(state.batter)),
    pitcherStats: buildPitcherStats(findPitcher(state.pitcher)),
    currentBatterPcode: state.batter?.trim() ? state.batter : null,
    recentPlays: collectRecentPlays(relay),
    inningPlays: collectInningPlays(relay),
    inningLine: buildInningLine(relay),
    currentAtBatPitches: parseCurrentAtBat(relay),
    lineups: buildLineups(relay),
    winRate: pickWinRate(relay),
  };
}

/** 베이스는 `"0"` 이나 빈 문자열이면 비어 있다. */
function isOccupied(base: string): boolean {
  return base !== '0' && base !== '';
}

/** `[득점, 안타, 실책, 볼넷]` 배열을 푼다. 경기 전에는 배열 자체가 없다. */
function parseRheb(values: number[] | null | undefined): Rheb | null {
  if (!values || values.length < 4) return null;
  return { r: values[0], h: values[1], e: values[2], b: values[3] };
}

/**
 * 선수 조회기. 라인업에 없으면 엔트리에서 찾는다 — 교체 투입 선수가 그렇다.
 */
function findPlayer(
  ...rosters: NaverLineupPlayer[][]
): (pcode: string) => NaverLineupPlayer | null {
  return (pcode: string) => {
    for (const roster of rosters) {
      const hit = roster.find((player) => player.pcode === pcode);
      if (hit) return hit;
    }
    return null;
  };
}

/** 타율·출루율 표기. 야구 관례대로 앞의 `0` 을 뗀다 (`0.312` → `.312`). */
function formatAverage(value: number | undefined | null): string | null {
  if (value == null || Number.isNaN(value)) return null;
  const text = value.toFixed(3);
  return text.startsWith('0.') ? text.slice(1) : text;
}

function buildBatterStats(
  player: NaverLineupPlayer | null,
): BatterStats | null {
  if (!player) return null;
  const parts: string[] = [];
  // 타수는 0 도 뜻이 있어 `!= null` 이고, 나머지는 0 이면 굳이 적지 않는다.
  if (player.ab != null) parts.push(`${player.ab}타수`);
  if (player.hit) parts.push(`${player.hit}안타`);
  if (player.hr) parts.push(`${player.hr}홈런`);
  if (player.rbi) parts.push(`${player.rbi}타점`);
  if (player.bb) parts.push(`${player.bb}볼넷`);
  if (player.so) parts.push(`${player.so}삼진`);
  return {
    name: player.name,
    pcode: player.pcode,
    seasonAvg: formatAverage(player.seasonHra),
    todayLine: parts.length > 0 ? parts.join(' ') : null,
  };
}

function buildPitcherStats(
  player: NaverLineupPlayer | null,
): PitcherStats | null {
  if (!player) return null;
  const parts: string[] = [];
  if (player.inn) parts.push(`${player.inn}이닝`);
  if (player.er != null) parts.push(`${player.er}자책`);
  if (player.kk) parts.push(`${player.kk}K`);
  return {
    name: player.name,
    pcode: player.pcode,
    seasonEra: player.seasonEra?.trim() ? player.seasonEra : null,
    todayLine: parts.length > 0 ? parts.join(' ') : null,
  };
}

/** 최신 타석이 앞에 오도록 정렬한 사본. **원본을 건드리지 않는다.** */
function relaysNewestFirst(relay: NaverTextRelayData): NaverTextRelay[] {
  return [...relay.textRelays].sort((a, b) => (b.no ?? 0) - (a.no ?? 0));
}

/** 최신순 중계 텍스트. 같은 문장이 여러 타석에 반복되므로 중복을 지운다. */
function collectRecentPlays(relay: NaverTextRelayData): string[] {
  const plays: { seq: number; text: string }[] = [];
  for (const atBat of relay.textRelays) {
    for (const option of atBat.textOptions) {
      const text = (option.text ?? '').trim();
      if (!text || SEPARATOR_RE.test(text)) continue;
      plays.push({ seq: option.seqno ?? 0, text });
    }
  }
  plays.sort((a, b) => b.seq - a.seq);

  const seen = new Set<string>();
  const result: string[] = [];
  for (const play of plays) {
    if (seen.has(play.text)) continue;
    seen.add(play.text);
    result.push(play.text);
    if (result.length >= RECENT_PLAYS_MAX) break;
  }
  return result;
}

/**
 * 이닝별 중계. `collectRecentPlays` 와 달리 **오래된 순**으로 담는다 — 그 이닝에 실제로
 * 있었던 순서대로 읽혀야 하기 때문이다.
 */
function collectInningPlays(relay: NaverTextRelayData): InningPlayGroup[] {
  const groups = new Map<string, InningPlayGroup>();
  const oldestFirst = [...relay.textRelays].sort(
    (a, b) => (a.no ?? 0) - (b.no ?? 0),
  );

  for (const atBat of oldestFirst) {
    const topBottom: 'top' | 'bottom' =
      atBat.homeOrAway === '0' ? 'top' : 'bottom';
    const key = `${atBat.inn}-${topBottom}`;
    let group = groups.get(key);
    if (!group) {
      group = { inning: atBat.inn, topBottom, texts: [] };
      groups.set(key, group);
    }
    for (const option of atBat.textOptions) {
      const text = (option.text ?? '').trim();
      if (!text || SEPARATOR_RE.test(text)) continue;
      group.texts.push(text);
    }
  }

  return [...groups.values()].sort((a, b) => {
    if (a.inning !== b.inning) return a.inning - b.inning;
    if (a.topBottom === b.topBottom) return 0;
    return a.topBottom === 'top' ? -1 : 1;
  });
}

/** 이닝별 득점. 아직 치르지 않은 이닝은 `-` 로 채워 양 팀의 칸 수를 맞춘다. */
function buildInningLine(relay: NaverTextRelayData): {
  home: string[];
  away: string[];
} {
  const home: string[] = [];
  const away: string[] = [];
  const lastInning = Math.max(
    ...Object.keys(relay.inningScore?.home ?? {}).map(Number),
    ...Object.keys(relay.inningScore?.away ?? {}).map(Number),
    1,
  );
  for (let inning = 1; inning <= lastInning; inning++) {
    home.push(relay.inningScore?.home?.[String(inning)] ?? '-');
    away.push(relay.inningScore?.away?.[String(inning)] ?? '-');
  }
  return { home, away };
}

/**
 * 플레이트 통과 높이(ft)를 PTS 운동학으로 계산한다.
 *
 * `crossPlateY` 평면에 닿는 시각 `t` 를 `y(t) = y0 + vy0·t + ay·t²/2` 에서 구해
 * `z(t)` 를 평가한다. 데이터가 빠졌거나 비물리적인 해가 나오면 `null` 이다.
 */
function plateHeight(pitch: NaverPtsPitch): number | null {
  const { y0, vy0, ay, z0, vz0, az, crossPlateY } = pitch;
  if (
    y0 == null ||
    vy0 == null ||
    ay == null ||
    z0 == null ||
    vz0 == null ||
    az == null
  ) {
    return null;
  }

  const targetY = crossPlateY ?? 1.417;
  const discriminant = vy0 * vy0 - 2 * ay * (y0 - targetY);
  if (!(discriminant >= 0)) return null;

  const t =
    ay !== 0 ? (-vy0 - Math.sqrt(discriminant)) / ay : (targetY - y0) / vy0;
  if (!Number.isFinite(t) || t <= 0) return null;

  const z = z0 + vz0 * t + (az * t * t) / 2;
  return Number.isFinite(z) ? z : null;
}

/**
 * 현재(최신) 타석의 투구들.
 *
 * 중계 텍스트(`type === 1`)와 투구 추적(`ptsOptions`)을 `pitchNum ↔ ballcount` 로 잇는다.
 * 최신 타석에 투구가 없으면(타석 시작 직후) 이전 타석으로 거슬러 올라간다.
 */
function parseCurrentAtBat(relay: NaverTextRelayData): PitchMark[] {
  for (const atBat of relaysNewestFirst(relay)) {
    const pitchOptions = atBat.textOptions.filter(
      (option) => option.type === 1 && option.pitchNum != null,
    );
    if (pitchOptions.length === 0) continue;

    const tracking = new Map<number, NaverPtsPitch>();
    for (const pts of atBat.ptsOptions ?? []) {
      if (pts.ballcount != null) tracking.set(pts.ballcount, pts);
    }

    const marks: PitchMark[] = pitchOptions.map((option) => {
      const num = option.pitchNum as number;
      const pts = tracking.get(num);
      const speed = Number(option.speed);
      return {
        num,
        result: (option.pitchResult ?? '').trim(),
        // 텍스트가 "3구 스트라이크" 로 와서 앞의 구수를 뗀다 — 번호는 `num` 이 이미 갖고 있다.
        resultText: (option.text ?? '').trim().replace(/^\d+구\s*/, ''),
        stuff:
          typeof option.stuff === 'string' && option.stuff.trim()
            ? option.stuff.trim()
            : null,
        speedKmh: Number.isFinite(speed) && speed > 0 ? speed : null,
        x: pts?.crossPlateX ?? null,
        z: pts ? plateHeight(pts) : null,
        topSz:
          pts?.topSz && pts.topSz > 0 ? pts.topSz : DEFAULT_STRIKE_ZONE.top,
        bottomSz:
          pts?.bottomSz && pts.bottomSz > 0
            ? pts.bottomSz
            : DEFAULT_STRIKE_ZONE.bottom,
        stance: pts?.stance ?? null,
      };
    });

    marks.sort((a, b) => a.num - b.num);
    return marks;
  }
  return [];
}

/**
 * 타순표. 교체로 같은 타순이 둘이면 `seqno` 가 큰 쪽(현재 투입 선수)만 남긴다.
 */
function buildLineupSlots(batters: NaverLineupPlayer[]): LineupSlot[] {
  const byOrder = new Map<number, NaverLineupPlayer>();
  for (const player of batters) {
    if (player.batOrder == null || player.batOrder < 1) continue;
    const current = byOrder.get(player.batOrder);
    if (!current || (player.seqno ?? 0) > (current.seqno ?? 0)) {
      byOrder.set(player.batOrder, player);
    }
  }

  return [...byOrder.entries()]
    .sort(([a], [b]) => a - b)
    .map(([batOrder, player]) => ({
      batOrder,
      pos: (player.posName ?? '').slice(0, 1) || '-',
      name: player.name,
      pcode: player.pcode,
      // 타석에 서기 전에는 타율이 0.000 으로 와서 뜻이 없다 — 타석 수로 거른다.
      todayAvg:
        player.pa != null && player.pa > 0
          ? formatAverage(player.todayHra)
          : null,
      hitAb: player.ab != null ? `${player.hit ?? 0}-${player.ab}` : null,
    }));
}

/** 양 팀 타순표. 라인업 발표 전에는 둘 다 비어 있어 `null` 로 돌려준다. */
function buildLineups(relay: NaverTextRelayData): RelaySnapshot['lineups'] {
  const home = buildLineupSlots(relay.homeLineup?.batter ?? []);
  const away = buildLineupSlots(relay.awayLineup?.batter ?? []);
  if (home.length === 0 && away.length === 0) return null;
  return { home, away };
}

/**
 * 승리 확률.
 *
 * 최신 타석의 `metricOption` 이 `0/0` 센티널일 수 있어 **비0 인 첫 항목**을 찾고,
 * 없으면 `lastValidMetricOption` 으로 폴백한다. 그것도 `0/0` 이면 `null` 이다
 * (경기 초반이거나 네이버가 주지 않는 경우).
 */
function pickWinRate(
  relay: NaverTextRelayData,
): { home: number; away: number } | null {
  const read = (
    metric: NaverMetricOption | undefined,
  ): { home: number; away: number } | null => {
    if (!metric) return null;
    const home = Number(metric.homeTeamWinRate);
    const away = Number(metric.awayTeamWinRate);
    if (!Number.isFinite(home) || !Number.isFinite(away) || home + away <= 0) {
      return null;
    }
    return { home, away };
  };

  for (const atBat of relaysNewestFirst(relay)) {
    const value = read(atBat.metricOption);
    if (value) return value;
  }
  return read(relay.lastValidMetricOption);
}
