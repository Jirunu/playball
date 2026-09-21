import { formatBalance } from '@/features/auth'

import type { RankingStats, UiTabType } from '../model/types'

/**
 * 비율을 백분율 문자열로.
 *
 * 🔴 **`null` 을 `0%` 로 메우지 않는다.** 적중률·수익률은 `null`("판정할 것이 없다")과
 * `0`("다 틀렸다")의 뜻이 다르고, 서버가 둘을 나눠 내려주는 이유가 그것이다.
 * `value * 100` 한 줄이 그 구분을 통째로 지운다.
 */
export function percent(value: number | null): string {
  return value === null ? '-' : `${(value * 100).toFixed(1)}%`
}

/**
 * 부호가 있는 포인트. **부호를 글자로 쓴다** — 색만으로 손익을 전달하지 않기 위해서다.
 *
 * 빼기 기호는 U+2212 다. 하이픈(`-`)은 글꼴에서 너비가 달라 `tabular-nums` 로 맞춘 자릿수가
 * 흔들린다.
 */
export function formatSignedPoint(pointStr: string): string {
  if (pointStr.startsWith('-')) return `−${formatBalance(pointStr.slice(1))}P`
  if (pointStr === '0') return '0P'
  return `+${formatBalance(pointStr)}P`
}

/** 지표 탭에 맞는 표시 규칙을 고른다. */
export function makeFormatter(metric: UiTabType): (row: RankingStats) => string {
  if (metric === 'NET_PROFIT') return (row) => formatSignedPoint(row.netProfitPoint)
  if (metric === 'STREAK') return (row) => `${row.streak}연속`
  if (metric === 'ROI') return (row) => percent(row.roi)
  return (row) => percent(row.hitRate)
}
