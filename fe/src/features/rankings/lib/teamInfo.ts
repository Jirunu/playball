import {
  KBO_TEAMS,
  teamColorOf,
  teamLogoOf,
  type KboTeamCode,
} from '@/features/betting-events'

/**
 * 정식명('KIA 타이거즈') 또는 축약명('KIA')을 KboTeamCode로 정규화한다.
 */
export function normalizeTeamCode(teamName: string | null | undefined): KboTeamCode | undefined {
  if (!teamName) return undefined
  const trimmed = teamName.trim()

  for (const team of KBO_TEAMS) {
    if (trimmed === team.value || trimmed === team.label || trimmed.startsWith(team.value)) {
      return team.value
    }
  }
  return undefined
}

/**
 * 구단 이름으로 로고 이미지 URL을 반환한다.
 */
export function getTeamLogo(teamName: string | null | undefined): string | undefined {
  const code = normalizeTeamCode(teamName)
  return code ? teamLogoOf(code) : undefined
}

/**
 * 구단 이름으로 대표 색상(HEX)을 반환한다.
 */
export function getTeamColor(teamName: string | null | undefined): string | undefined {
  const code = normalizeTeamCode(teamName)
  return code ? teamColorOf(code) : undefined
}

/**
 * 구단 정식 명칭을 반환한다 ('KIA' -> 'KIA 타이거즈').
 */
export function getTeamFullName(teamName: string | null | undefined): string {
  if (!teamName) return '-'
  const code = normalizeTeamCode(teamName)
  if (!code) return teamName
  return KBO_TEAMS.find((t) => t.value === code)?.label ?? teamName
}
