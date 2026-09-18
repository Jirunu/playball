// 스트라이크존 좌표 변환 (S15P21A503-774).
//
// 상수는 `ai/kbo-web-prototype/components/StrikeZoneChart.tsx` 에서 가져왔다. **UI 는 안
// 가져오고 숫자만 가져온다** — 좌표계·존 반폭·기본 존 높이는 시행착오로 얻은 값이라 다시
// 구하면 손해다 (`INTEGRATION.md` §4-4 가 "화면 로직이 아니라 데이터 가공 로직" 으로 분류한
// 것과 같은 성격이다).
//
// 🔴 **아무것도 import 하지 않는 순수함수만 둔다** (`utils/` 규칙). React·DOM 을 모른다.

import type { RelayPitch } from '@/features/game-info/model/relayTypes'

/** 그리는 좌표계. SVG `viewBox` 가 그대로 쓴다. */
export const ZONE_VIEW = { width: 200, height: 200 } as const

/** 보이는 가로 범위 (ft). 존 바깥으로 빠진 공도 화면 안에 들어오게 넉넉히 잡는다. */
const X_MIN = -1.7
const X_MAX = 1.7

/**
 * 존 좌우 경계 (ft).
 *
 * 홈플레이트 반폭 `0.708` 에 **공 반지름을 더한 값**이다 — 공이 플레이트에 걸치기만 해도
 * 스트라이크라서, 판정 경계는 플레이트보다 넓다.
 */
const ZONE_HALF_X = 0.83

/** 존 위아래 바깥 여유 (ft). */
const Z_PAD = 0.7

/**
 * 존 상·하단 기본값 (ft).
 *
 * ⚠️ 응답의 `topSz`·`bottomSz` 는 **PTS 가 없어도 기본값이 들어와 `null` 이 아니다.**
 * 그래서 이 상수는 **투구가 하나도 없을 때**만 쓰인다.
 */
const DEFAULT_TOP_SZ = 3.4
const DEFAULT_BOTTOM_SZ = 1.6

/**
 * 투구 결과를 색 갈래로 나눈다.
 *
 * 🔴 **코드의 뜻을 글자로 옮기지 않는다.** BE DTO 주석은 `S`를 *스트라이크* · `T`를 *헛스윙*
 * 이라 하고 프로토타입은 `S`를 *헛스윙* · `T`를 *루킹* 이라 한다 — **어긋나서 어느 쪽을
 * 골라도 지어내는 것이 된다.** 화면 글자는 응답이 함께 주는 `resultText` 를 쓴다.
 *
 * 그래서 색도 **두 출처가 일치하는 것만** 가른다.
 *
 * | 갈래 | 코드 | 두 출처가 일치하는가 |
 * |---|---|---|
 * | `ball` | `B` | ✅ 둘 다 "볼" |
 * | `inPlay` | `H` | ✅ 둘 다 "타격/인플레이" |
 * | `strike` | 그 외 | 세부 뜻은 갈리지만 **"볼이 아니다" 는 같다** |
 */
export type PitchKindGroup = 'ball' | 'strike' | 'inPlay'

export function pitchGroupOf(result: string): PitchKindGroup {
  if (result === 'B') return 'ball'
  if (result === 'H') return 'inPlay'
  return 'strike'
}

/** 존 안에 찍을 점 하나. */
export type ZonePoint = {
  num: number
  /** `ZONE_VIEW` 좌표계 기준 */
  cx: number
  cy: number
  group: PitchKindGroup
  /** 응답이 준 문구 그대로. 보조기술용 */
  label: string
}

export type ZoneLayout = {
  /** 존 사각형. `ZONE_VIEW` 좌표계 */
  zone: { x: number; y: number; width: number; height: number }
  points: ZonePoint[]
  /** 좌표가 없어 못 찍은 투구 수. 화면이 그 사실을 적을 수 있다 */
  missingCount: number
}

/**
 * 투구 목록을 존 그림으로 바꾼다.
 *
 * 🔴 **좌표가 없는 투구는 점만 빠지고 `missingCount` 로 남는다.** PTS 를 주지 않는 구장이
 * 있어 자주 생기는데, 조용히 사라지면 화면의 점 개수와 실제 투구 수가 어긋난다.
 *
 * 🔴 **투구가 하나도 없어도 존 사각형은 돌려준다.** 부르는 쪽이 틀을 항상 그려서, 타석이
 * 바뀔 때마다 영역이 나타났다 사라지지 않게 한다.
 */
export function toZoneLayout(pitches: readonly RelayPitch[]): ZoneLayout {
  // 존 높이는 **마지막 투구 기준**이다. 타석 중에 거의 바뀌지 않지만, 바뀐다면 최신이 맞다.
  const last = pitches.at(-1)
  const topSz = last?.topSz ?? DEFAULT_TOP_SZ
  const bottomSz = last?.bottomSz ?? DEFAULT_BOTTOM_SZ

  const zMax = topSz + Z_PAD
  const zMin = bottomSz - Z_PAD

  const toX = (x: number): number => ((x - X_MIN) / (X_MAX - X_MIN)) * ZONE_VIEW.width
  // SVG 는 y 가 아래로 자란다. 높이는 위로 자라므로 뒤집는다.
  const toY = (z: number): number =>
    ZONE_VIEW.height - ((z - zMin) / (zMax - zMin)) * ZONE_VIEW.height

  const zoneX0 = toX(-ZONE_HALF_X)
  const zoneX1 = toX(ZONE_HALF_X)
  const zoneY0 = toY(topSz)
  const zoneY1 = toY(bottomSz)

  const points: ZonePoint[] = []
  let missingCount = 0

  for (const pitch of pitches) {
    if (pitch.x === null || pitch.z === null) {
      missingCount += 1
      continue
    }
    points.push({
      num: pitch.num,
      cx: toX(pitch.x),
      cy: toY(pitch.z),
      group: pitchGroupOf(pitch.result),
      label: pitch.resultText,
    })
  }

  return {
    zone: { x: zoneX0, y: zoneY0, width: zoneX1 - zoneX0, height: zoneY1 - zoneY0 },
    points,
    missingCount,
  }
}
