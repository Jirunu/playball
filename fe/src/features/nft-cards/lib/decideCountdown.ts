/**
 * 결정 시간 카운트다운. 순수함수만 둔다 — 아무것도 import 하지 않는다 (코드 규칙 5).
 *
 * 🔴 **서버가 남은 초가 아니라 만료 "시각" 을 주는 이유**가 여기 있다. 남은 초로 받으면
 * 응답 지연과 시계 차이가 그대로 화면에 쌓여 카운트다운이 튄다. 시각을 받아 매 순간
 * 다시 계산하면 폴링 응답이 늦어도 숫자가 흔들리지 않는다.
 *
 * ⚠️ **0 이 되어도 프론트가 상태를 뒤집지 않는다** (코드 규칙 6). 폐기 판정은 서버의
 * 만료 배치가 하고, 화면은 버튼을 잠그고 서버가 `EXPIRED` 라고 말해 줄 때까지 기다린다.
 * 사용자 시계가 빠르면 아직 살아 있는 결과를 화면이 먼저 죽일 수 있기 때문이다.
 */

/** 남은 밀리초. 시각이 없거나 이미 지났으면 `0`. */
export function remainingMs(expiresAt: string | null, now: number): number {
  if (expiresAt === null) return 0
  const end = new Date(expiresAt).getTime()
  // 서버가 보낸 값이 깨져 있으면 `NaN` 이다. 그대로 두면 화면에 `NaN:NaN` 이 찍힌다.
  if (Number.isNaN(end)) return 0
  return Math.max(0, end - now)
}

/**
 * `m:ss` 문구. 30분이 최대라 시간 단위가 필요 없다.
 *
 * **올림한다.** 남은 1.4초를 `0:01` 로 보여주고 1초 뒤 `0:00` 이 되는 편이, 내림해서
 * `0:01` 이 두 번 찍히는 것보다 정직하다.
 */
export function formatRemaining(ms: number): string {
  const totalSeconds = Math.ceil(ms / 1000)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes.toString()}:${seconds.toString().padStart(2, '0')}`
}
