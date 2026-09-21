/**
 * 맞대결에서 **두 구단 색이 너무 비슷할 때** 경계를 살려 낸다.
 *
 * ## 무엇이 문제였나
 *
 * 맞대결은 좌우 **면적**으로 우세를 말한다. 그런데 두 색이 비슷하면 경계가 안 보이고,
 * 경계가 안 보이면 면적도 읽히지 않는다 — 이 화면의 핵심 신호가 통째로 사라진다.
 * (팀이 누구인지는 로고가 말하므로 식별은 별개 문제다.)
 *
 * 10개 구단 45쌍을 CIELab 으로 재 보면 **6쌍(13%)** 이 걸린다. 색상만 비슷한 게 아니라
 * **명도까지 거의 같다** 는 것이 공통점이다 — 흑백으로 바꾸면 한 덩어리다.
 *
 * | ΔE | 명도비 | 조합 |
 * |---|---|---|
 * | 9.7 | 1.09 | LG `#C40037` · SSG `#CE0E2D` |
 * | 12.8 | **1.02** | 롯데 `#041E42` · 두산 `#1A1B2E` |
 * | 13.5 | 1.22 | KIA · SSG |
 * | 17.5 | 1.24 | 두산 · KT |
 * | 19.8 | **1.05** | 삼성 `#074CA1` · NC `#315288` |
 * | 22.2 | 1.33 | LG · KIA |
 *
 * 다음으로 가까운 쌍은 롯데 · NC 인데 ΔE 24.7 에 명도비 2.12 라 이미 눈으로 갈린다.
 * `CLASH_DELTA_E` 를 그 사이에 둔 근거다.
 *
 * ## 어떻게 고치나 — 명도만 민다
 *
 * 열세 팀 색의 `L*` 만 선두 반대쪽으로 옮긴다. **`a*`·`b*` 는 건드리지 않으므로 색상과
 * 채도가 정의상 그대로다** — 여전히 그 팀 색으로 읽히고, 새로운 색을 하나도 들이지 않는다.
 *
 * 🔴 미는 방향을 고정하지 않는다. 어둡게만 하면 검은 팀(KT `#000000`, 두산)끼리 붙었을 때
 * 아무 일도 일어나지 않는다. **선두의 `L*` 에서 더 멀어지는 쪽**을 골라, 어두운 대결에서는
 * 밝히고 밝은 대결에서는 어둡게 한다.
 *
 * ## 왜 항상 적용하지 않나
 *
 * 39쌍은 지금도 잘 갈린다. 거기까지 손대면 **이유 없이 구단 색이 틀어진다.** 브랜드 정확도는
 * 이 저장소가 이미 한 번 값을 치르고 지킨 것이다 — 한화는 WCAG AA 미달(3.37)인데도 원색을
 * 유지하기로 했다(`features/betting-events/lib/teamColor.ts`).
 */

/** `L*a*b*` (D65). */
type Lab = [number, number, number]

/**
 * 이 밑으로 가까우면 경계가 안 보인다고 본다.
 *
 * 위 표의 6번째(22.2)와 7번째(24.7) 사이다. 올리면 멀쩡한 조합까지 색이 틀어지고, 내리면
 * LG · KIA 가 빠진다.
 */
const CLASH_DELTA_E = 23

/**
 * 목표 **명도비**. 여기에 닿을 때까지만 민다.
 *
 * ## 🔴 고정폭으로 밀면 어두운 대결이 안 고쳐진다
 *
 * 처음에는 `L*` 를 18 만큼 밀었다. 대부분 통했는데 **두산 · KT 한 쌍이 그대로였다**(명도비
 * 1.24 → 1.24). 검정은 더 어두워질 수 없고, 반대로 18 을 밝혀 봐야 명도비가 1.21 이라
 * 되레 나빠진다 — 어두운 영역에서는 `L*` 차이가 명도비로 거의 안 바뀌기 때문이다.
 *
 * 그래서 폭이 아니라 **결과**를 목표로 잡는다. 필요한 만큼만 밀어 여기에 닿으면 멈춘다 —
 * 잘 갈리는 조합은 조금만 손대고, 검정끼리 붙은 조합은 그만큼 더 민다.
 *
 * 1.9 는 지금도 눈으로 갈리는 조합(롯데 · NC 가 2.12)의 바로 아래다.
 */
const TARGET_RATIO = 1.9

/** 미는 폭의 탐색 범위(`L*`). 여기까지 밀어도 목표에 못 닿으면 가장 나은 값을 쓴다. */
const SHIFT_STEP = 2
const MAX_SHIFT = 48

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** `#rrggbb` → `[r, g, b]` (0~255). 형식이 아니면 `null` — 색을 지어내지 않는다. */
function parseHex(hex: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  if (match === null) return null

  const value = Number.parseInt(match[1] as string, 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** sRGB 감마를 벗긴다. 밝기 계산은 선형 광량에서 해야 맞다. */
function toLinear(channel: number): number {
  const v = channel / 255
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

function toGamma(linear: number): number {
  const v = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055
  return Math.round(clamp(v, 0, 1) * 255)
}

function toLab([r, g, b]: [number, number, number]): Lab {
  const lr = toLinear(r)
  const lg = toLinear(g)
  const lb = toLinear(b)

  // sRGB → XYZ (D65), 백색점으로 정규화
  const x = (lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047
  const y = lr * 0.2126 + lg * 0.7152 + lb * 0.0722
  const z = (lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116)
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))]
}

/**
 * `L*` 를 옮긴 색이 **sRGB 안에 남는가**.
 *
 * 🔴 벗어나면 `toGamma` 가 채널을 0~255 로 자르는데, **그 순간 채도가 바뀐다.** 실제로
 * KIA `#EA0029` 를 밝히면 `rgb(255 79 78)` — 빨강이 아니라 살구색이 나왔다. "명도만 민다"
 * 는 약속이 거기서 깨진다. 그래서 자르지 않아도 되는 후보를 먼저 찾는다.
 */
function inGamut([l, a, b]: Lab): boolean {
  const fy = (l + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200

  const inv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787)
  const x = inv(fx) * 0.95047
  const y = inv(fy)
  const z = inv(fz) * 1.08883

  const channels = [
    x * 3.2406 + y * -1.5372 + z * -0.4986,
    x * -0.9689 + y * 1.8758 + z * 0.0415,
    x * 0.0557 + y * -0.204 + z * 1.057,
  ]

  // 반올림 오차만큼은 봐준다. 자를 픽셀이 없다는 뜻이다.
  return channels.every((channel) => channel >= -0.002 && channel <= 1.002)
}

function fromLab([l, a, b]: Lab): [number, number, number] {
  const fy = (l + 16) / 116
  const fx = fy + a / 500
  const fz = fy - b / 200

  const inv = (t: number) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787)
  const x = inv(fx) * 0.95047
  const y = inv(fy)
  const z = inv(fz) * 1.08883

  // XYZ → sRGB. 명도를 크게 밀면 색역을 벗어날 수 있어 `toGamma` 가 잘라 낸다.
  const r = toGamma(x * 3.2406 + y * -1.5372 + z * -0.4986)
  const g = toGamma(x * -0.9689 + y * 1.8758 + z * 0.0415)
  const bl = toGamma(x * 0.0557 + y * -0.204 + z * 1.057)

  return [r, g, bl]
}

/** CIE76. 두 색이 얼마나 다르게 **보이는가**. */
function deltaE(a: Lab, b: Lab): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

/** WCAG 상대 휘도. 흑백으로 바꿨을 때의 밝기다. */
function luminance([r, g, b]: [number, number, number]): number {
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b)
}

/**
 * 두 밝기의 **명도비**.
 *
 * `L*` 차이가 아니라 이 값을 목표로 삼는 이유는 어두운 쪽에 붙은 `+0.05`(화면 반사광) 때문
 * 이다. 검정 근처에서는 `L*` 가 10 씩 벌어져도 이 비는 거의 안 움직인다 — 눈에 보이는 것을
 * 재려면 여기를 봐야 한다.
 */
function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/**
 * 선두 색과 너무 비슷하면, 열세 팀 색의 **명도만** 밀어 돌려준다.
 *
 * 충분히 다르거나 색을 읽지 못하면 **받은 값을 그대로** 돌려준다 — 손대야 할 이유가 없을 때
 * 손대지 않는 것이 이 함수의 기본값이다.
 *
 * @param leader 선두(맞대결 왼쪽) 구단 색 `#rrggbb`
 * @param trailing 열세(오른쪽) 구단 색 `#rrggbb`
 */
export function separateFromLeader(leader: string, trailing: string): string {
  const leaderRgb = parseHex(leader)
  const trailingRgb = parseHex(trailing)
  if (leaderRgb === null || trailingRgb === null) return trailing

  const leaderLab = toLab(leaderRgb)
  const trailingLab = toLab(trailingRgb)
  if (deltaE(leaderLab, trailingLab) >= CLASH_DELTA_E) return trailing

  /*
    🔴 **필요한 만큼만 민다.** 조금씩 폭을 키우며 양방향을 같이 보다가, 목표 명도비에 먼저
    닿는 쪽에서 멈춘다. 잘 갈리는 조합은 살짝만 틀어지고, 검정끼리 붙은 조합은 그만큼 더
    간다 — 폭을 하나로 고정할 때 생기던 "어떤 쌍은 과하고 어떤 쌍은 모자란" 문제가 없다.

    어둡게 하는 쪽을 먼저 본다. 무대가 어두운 네이비라 짙어지는 편이 자연스럽고, 밝히면
    채도가 높은 색이 흰쪽으로 몰려 물 빠져 보인다. 검정처럼 더 내려갈 데가 없으면 범위를
    벗어나 저절로 건너뛰고 밝히는 쪽이 남는다.
  */
  const leaderLum = luminance(leaderRgb)

  let clean: Lab | null = null
  let clippedDark: Lab | null = null
  let clippedLight: Lab | null = null
  let best: { lab: Lab; ratio: number } | null = null

  for (let shift = SHIFT_STEP; shift <= MAX_SHIFT; shift += SHIFT_STEP) {
    for (const direction of [-1, 1] as const) {
      const lightness = trailingLab[0] + direction * shift
      if (lightness < 0 || lightness > 100) continue

      const lab: Lab = [lightness, trailingLab[1], trailingLab[2]]
      const ratio = contrast(leaderLum, luminance(fromLab(lab)))

      if (best === null || ratio > best.ratio) best = { lab, ratio }
      if (ratio < TARGET_RATIO) continue

      if (inGamut(lab)) {
        clean ??= lab
        break
      }
      if (direction < 0) clippedDark ??= lab
      else clippedLight ??= lab
    }

    // 자르지 않아도 되는 답을 찾았으면 더 밀 이유가 없다.
    if (clean !== null) break
  }

  /*
    우선순위가 넷이다.

    1. 목표에 닿으면서 **색역 안에 남는** 값 — 채도가 온전히 보존된다
    2. 잘려야 한다면 **어두운 쪽** — 채도 높은 색은 밝힐 때만 심하게 망가진다. 빨강을
       밝히면 `r` 이 255 에 막혀 `rgb(255 79 78)` 살구색이 되지만, 어둡게 하면 이미 0 에
       가깝던 `g`·`b` 가 0 으로 눌릴 뿐이라 `rgb(152 0 26)` 진홍으로 남는다
    3. 그것도 없으면 밝은 쪽 — 검정처럼 더 내려갈 데가 없는 경우다
    4. 어느 것도 목표에 못 닿으면 **그중 가장 잘 갈리는** 값
  */
  const chosen = clean ?? clippedDark ?? clippedLight ?? best?.lab
  return chosen === undefined ? trailing : toCss(fromLab(chosen))
}

function toCss([r, g, b]: [number, number, number]): string {
  return `rgb(${r} ${g} ${b})`
}
