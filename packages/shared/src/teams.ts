// KBO 10개 구단. `users.supportedTeam`(응원 구단)이 이 목록의 `code` 를 저장한다.
//
// `statuses.ts` 가 아니라 별도 파일인 이유: 그 파일은 머리말이 자기 자격을 "ERD 가
// String @db.VarChar 로 저장하고 Prisma enum 도 CHECK 도 걸지 않는 **상태값**" 으로
// 못 박아 두었다. 구단은 저장 방식은 같지만 이름이 달린 객체 배열이라 성격이 다르다.

/**
 * 구단 목록. **`code` 가 한글 축약명이다** (S15P21A503-617, ADR-0013).
 *
 * 저장소의 다른 코드값(`USER_ROLES` · 상태값)은 전부 영문 대문자라 관례와는 어긋난다.
 * 그럼에도 축약명인 이유는 **변환표를 만들지 않기 위해서**다 — 이 값이 이미
 * `kbo_games.awayTeam`·`homeTeam`(스크래퍼 원본)과 같은 문자열이라, "내 구단 경기" 를
 * 찾을 때 변환 없이 그대로 비교된다. `KboGame` 주석이 변환표의 비용(팀 추가·개명 시
 * 두 곳이 어긋남)을 이미 적어 두었다.
 *
 * 🔴 **두 축이 같은 문자열이지만 보증 관계는 아니다.** `kbo_games` 의 팀명은 스크래퍼가
 * 준 값 그대로이고 BE 가 검증하지 않는다(`status` 와 달리 거르는 곳이 없다). KBO 가
 * 표기를 바꾸면 **조인이 조용히 0건이 된다** — 오류도 로그도 나지 않는다. 그 침묵을
 * 깨는 것이 S15P21A503-687 이다.
 *
 * **색은 여기 없다.** 화면에 쓰는 구단 대표색은 `fe/src/features/betting-events/lib/
 * teamColor.ts` 가 들고 있다. 이 상수에 올려도 읽는 코드가 지금 하나도 없어서, FE 가
 * 자기 표를 이 상수로 교체하는 시점에 함께 옮긴다.
 *
 * ⚠️ FE 의 `KBO_TEAMS` 와 값이 같지만 **열쇠가 다르다** — FE 의 색표는 정식명(`label`)로
 * 찾고 이 목록은 `code` 가 열쇠다. 교체할 때 그 차이를 넘어야 한다 (S15P21A503-684).
 */
export const KBO_TEAMS = [
  { code: '한화', name: '한화 이글스' },
  { code: '롯데', name: '롯데 자이언츠' },
  { code: '두산', name: '두산 베어스' },
  { code: 'LG', name: 'LG 트윈스' },
  { code: '삼성', name: '삼성 라이온즈' },
  { code: 'KIA', name: 'KIA 타이거즈' },
  { code: 'SSG', name: 'SSG 랜더스' },
  { code: 'KT', name: 'KT 위즈' },
  { code: 'NC', name: 'NC 다이노스' },
  { code: '키움', name: '키움 히어로즈' },
] as const;

/**
 * 구단 코드. `users.supportedTeam` 은 `VarChar(20)` nullable 이고 NULL 은 미선택이다.
 *
 * DB 에 FK 도 CHECK 도 없어서 **오타를 막는 곳이 이 타입뿐이다.** 실행 경로의 강제는
 * 입구(DTO)가 한다 — S15P21A503-619 가 가입 요청에 `@IsIn` 을 건다.
 */
export type KboTeamCode = (typeof KBO_TEAMS)[number]['code'];
