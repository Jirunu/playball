/**
 * @file NFT 생성 요청의 구단 코드 판정
 * @description GPU 에 보낼 team_key 로 쓸 수 있는 값인지 한곳에서 정한다.
 */

import { KBO_TEAMS } from '@app/shared';

/**
 * 구단 코드 목록.
 *
 * `sign-up.request.dto.ts` · `update-my-profile.request.dto.ts` 가 이미 같은 줄을 쓴다.
 * 공용 헬퍼를 새로 만들지 않고 그 관례를 따른다.
 */
const KBO_TEAM_CODES: readonly string[] = KBO_TEAMS.map((team) => team.code);

/**
 * GPU 에 `team_key` 로 보낼 수 있는 값인지 (S15P21A503-759, 계약 -816).
 *
 * ## 🔴 두 경우를 **같게** 다룬다
 *
 * | | |
 * |---|---|
 * | `null` (미선택) | 정상값이다. `users.supportedTeam` 은 nullable 이고 기본값도 백필도 없다 |
 * | 목록에 없는 문자열 | **DB 가 값을 검사하지 않는다** — FK 도 CHECK 도 없어 이론상 아무 문자열이나 들어간다 (`schema.prisma` 의 `supportedTeam` 주석) |
 *
 * 가르지 않는 이유는 **사용자가 할 일이 같아서**다 — 구단을 (다시) 고르는 것 하나다.
 * GPU 쪽 템플릿이 정확히 10개라 목록 밖 값은 확정 실패이고, 기다린다고 달라지지 않는다.
 *
 * ⚠️ **이 판정이 유일한 방어선은 아니다.** 입구(DTO)의 `@IsIn` 이 먼저 막는다. 여기서
 * 다시 보는 것은 그 입구를 지나기 전에 들어온 값과, **업로드 뒤에 구단이 바뀐 경우**
 * 때문이다 — `PATCH /users/me` 가 `supportedTeam: null` 을 받는다.
 */
export function isUsableTeamKey(value: string | null): value is string {
  return value !== null && KBO_TEAM_CODES.includes(value);
}
