/**
 * @file restricted-name.ts
 * @description 아이디·닉네임 사용 금지어 판정 (S15P21A503-861).
 *
 * 두 규칙을 한 문 앞에 세운다 — **운영 주체 사칭어**와 **욕설**이다. 둘은 성격이 달라
 * 판정 방식도 반대다(§사칭어 · §욕설). 이 파일이 세 경로(가입 · 중복확인 · 내 정보 수정)의
 * 유일한 판정처다.
 */

import { HttpStatus, Logger } from '@nestjs/common';
import { AppException } from '../errors/app.exception';
import { ERROR_CODES } from '../errors/codes';
import { containsProfanity } from './profanity';

/**
 * 🔴 **운영 주체를 가리키는 말만 담는다. 욕설 필터가 아니다** (S15P21A503-819 의 기준을 잇는다).
 *
 * 닉네임은 다른 사용자에게 보이는 유일한 이름이라, `운영자` 라는 이름이 남긴 댓글은 운영진의
 * 말처럼 읽힌다. 담을지 말지는 **화면에서 실제로 운영진을 부르는 말인가**로 가른다 —
 * `fe/src` 등장 횟수로 확인했다(`관리자` 167 · `시스템` 27 · `운영`계열 33 · `고객센터` 2).
 *
 * ⚠️ **접두사 일치다.** 완전 일치면 `admin09`·`관리자1` 이 전부 통과한다. 뒤에 숫자를 붙이는
 * 것은 *"같은 이름의 또 다른 사람"* 을 뜻하는 흔한 관행이고(`yebin1`), 바로 그 관행 때문에
 * `admin09` 가 **"운영자 9번"** 으로 읽힌다.
 *
 * 접두사라서 짧은 말을 넣으면 안 된다. 여기 없는 것과 그 이유:
 *
 * | 후보 | 왜 뺐나 |
 * |---|---|
 * | `support` | 사칭할 대상이 없다 — 고객지원 창구가 없고 화면 등장 0회다. 한국어는 `고객` 이 덮는다 |
 * | `mod` · `bot` | `modern` · `bottle` 을 잡는다 |
 * | `kbo` | `kbo팬` 류를 잡는다. 사칭보다 정상 사용이 압도적이다 |
 *
 * 뒤에 붙이는 사칭(`진짜운영자`)은 놓친다. 나타나면 한 줄 더한다 — **넓히는 쪽으로 기울지
 * 않는다.** 오탐은 "그 사람이 계정을 못 만드는 것" 이고, 아이디는 가입 후 바꿀 수도 없다.
 */
const IMPERSONATION_PREFIXES: readonly string[] = [
  // 한글 — 짧은 쪽이 긴 쪽을 흡수한다. `관리` 가 `관리자`·`관리팀` 을, `운영` 이
  // `운영자`·`운영팀`·`운영진` 을 덮으므로 긴 항목을 따로 두지 않는다.
  '관리',
  '운영',
  '고객',
  '공식',
  '시스템',
  // 영문
  'admin',
  'official',
  'system',
  'root',
];

/**
 * 완전 일치로 내려 둔 것들. 기준은 **"접두사로 두면 정상 이름을 데려가는가"** 하나다.
 *
 * | 항목 | 접두사로 두면 |
 * |---|---|
 * | `gm` | 두 글자라 자석이 된다 — `gmail`·`gmarket` 이 전부 막힌다 |
 * | `master` | `mastermind`·`masterpiece` 가 막힌다. 둘 다 평범한 핸들이다 |
 * | `staff` | 위와 같은 이유로 맞춰 둔다 |
 *
 * ⚠️ **`master`·`staff` 는 위 접두사 목록과 성격이 다르다.** 저쪽은 *이 서비스가 실제로
 * 운영진을 부르는 말*이라 `admin09` 가 "운영자 9번" 으로 읽히지만, 이 둘은 화면 등장 0회다.
 * 사칭이 성립하는 것은 **그 단어 자체**를 이름으로 쓸 때이고 `master1` 은 그냥 핸들이다.
 * (S15P21A503-819 는 이 둘을 아예 뺐었다. -861 에서 완전 일치로만 되살린다.)
 */
const IMPERSONATION_EXACT: readonly string[] = ['gm', 'master', 'staff'];

/**
 * 비교 전에 **읽는 사람에게 같은 이름**인 것들을 한 모양으로 모은다. `_admin_`·`A D M I N` 은
 * 화면에서 `admin` 과 구분되지 않는다. S15P21A503-819 의 FE 규칙과 같은 식이다.
 *
 * ⚠️ **숫자는 지우지 않는다.** 지우면 `gm` 이 `g1m`·`9g9m9` 까지 데려가 무엇이 막힐지
 * 예측할 수 없게 된다.
 */
function normalize(value: string): string {
  return value.toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
}

/** 거절 사유. 사용자가 해야 할 일이 서로 다르다. */
export type NameViolation = 'IMPERSONATION' | 'PROFANITY';

/**
 * 이름이 걸리는지 본다.
 *
 * 사칭어를 먼저 본다 — 둘 다 걸리는 이름이면 더 구체적인 쪽을 알려 주는 것이 낫다.
 *
 * ⚠️ **욕설 판정에는 원문을 넘긴다.** `containsProfanity` 가 자체 정규화(`squash`)와 정상어
 * 보정을 갖고 있어서, 여기서 미리 다듬으면 그 튜닝이 어긋난다.
 *
 * @param value 검사할 아이디 또는 닉네임
 * @returns 걸린 사유. 통과면 `null`
 */
export function findNameViolation(value: string): NameViolation | null {
  const normalized = normalize(value);

  if (
    IMPERSONATION_EXACT.includes(normalized) ||
    IMPERSONATION_PREFIXES.some((prefix) => normalized.startsWith(prefix))
  ) {
    return 'IMPERSONATION';
  }

  return containsProfanity(value) ? 'PROFANITY' : null;
}

/**
 * 중복확인(`GET /auth/availability`)용. **던지지 않고 로그도 남기지 않는다** — 버튼을 누를
 * 때마다 도는 경로라 같은 로그를 두면 소음이 된다.
 */
export function isNameAllowed(value: string): boolean {
  return findNameViolation(value) === null;
}

/**
 * 🔴 **로그에 값을 남기고 누가 시도했는지는 남기지 않는다.** 이 로그의 목적은 *"오탐이
 * 많은지"* 판단이고 어떤 값이 걸렸는지 모르면 그 판단을 할 수 없다. 반대로 사람을 함께
 * 남기면 그 대장이 된다 — 댓글 클린봇과 같은 규칙이다(`comments.service.ts`).
 */
const logger = new Logger('RestrictedName');

/**
 * 거절 문구. **에러 코드는 하나이고 문구로 가른다** — 화면이 할 일이 *"그 칸으로 돌아가
 * 고쳐라"* 로 같아서 코드를 가를 실익이 없다. 대신 FE 가 서버 `message` 를 그대로 그리므로
 * (`fe/src/app/api/errorView.ts`) 이 문장이 사용자에게 그대로 도착한다.
 */
const MESSAGES: Record<NameViolation, (label: string) => string> = {
  IMPERSONATION: (label) =>
    `운영자로 오해할 수 있는 ${label}입니다. 다른 ${label}를 입력해 주세요.`,
  PROFANITY: () => '부적절한 표현이 포함되어 있습니다.',
};

/**
 * 가입·내 정보 수정용. 걸리면 400 으로 던진다.
 *
 * @param label 사용자에게 보일 칸 이름 (`아이디` · `닉네임`)
 * @param value 검사할 값
 * @throws {AppException} 400 `USER_NAME_NOT_ALLOWED`
 */
export function assertNameAllowed(label: string, value: string): void {
  const violation = findNameViolation(value);
  if (violation === null) return;

  logger.warn(`${label} 거절 (${violation}): ${JSON.stringify(value)}`);
  throw new AppException(
    ERROR_CODES.USER_NAME_NOT_ALLOWED,
    HttpStatus.BAD_REQUEST,
    MESSAGES[violation](label),
  );
}
