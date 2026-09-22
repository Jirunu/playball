/**
 * @file profanity.ts
 * @description 욕설 판정. 사전 라이브러리를 보정해 한 겹으로 감싼다.
 *
 * 댓글 클린봇(S15P21A503-723)으로 태어났고, 아래 튜닝은 전부 **야구 응원 댓글**을 기준으로
 * 맞춘 값이다. S15P21A503-861 이 이름(아이디·닉네임) 검사에도 쓰려고 `common/` 으로 옮겼다 —
 * `modules/` 끼리는 import 할 수 없다(`no-cross-module-import`).
 *
 * 🔴 **이름 쪽 사정 때문에 이 파일을 넓히지 않는다.** 여기를 한 줄 고치면 댓글이 먼저 깨진다.
 * 이름에만 해당하는 규칙은 `restricted-name.ts` 에 둔다.
 */

import { check } from 'korcen';

/**
 * 🔴 **korcen 이 정상 한국어를 막는 자리를 되살린다.**
 *
 * korcen 은 띄어쓰기 우회(`시 발`)를 잡으려고 `시` + 공백 + `발` 을 욕설로 본다. 그런데
 * 한국어의 **`~할 시`(when)** 와 **`발-` 로 시작하는 한자어**가 만나면 정확히 그 모양이 된다:
 *
 * ```
 * 경기 취소 시 발표합니다      우천 시 발권 취소
 * 연장 시 발생하는 규칙        득점 시 발동되는 보너스
 * ```
 *
 * **전부 막힌다.** 실측으로 확인했고, 야구 댓글에 충분히 나올 수 있는 문장이다.
 *
 * 단어 목록(`발생`·`발표`·`발권`…)을 나열하는 대신 **규칙 하나**로 가른다 —
 * `시` 뒤의 `발` 에 **한글이 바로 붙어 있으면** 그것은 `발X` 라는 단어이지 욕설이 아니다.
 *
 * | | `발` 다음 | 판정 |
 * |---|---|---|
 * | `경기 시 발생한` | `생` (한글) | 정상어 → 지운다 |
 * | `시 발` · `시 발 뭐야` | 없음 · 공백 | 욕설 → 그대로 둔다 |
 *
 * ⚠️ 공백이 **있을 때만** 적용한다. 붙여 쓴 `시발`·`시발점` 은 korcen 이 자체 문맥 판단으로
 * 이미 옳게 가른다(`시발점`·`씨받이` 는 통과한다).
 */
const LEGITIMATE_PATTERNS: readonly RegExp[] = [/시\s+발(?=[가-힣])/g];

/**
 * 🔴 **korcen 이 놓치는 것.**
 *
 * 추측이 아니라 **실측 목록**이다. 야구 커뮤니티 표현과 최신 우회 표기를 모은 코퍼스로
 * 재 보니 korcen 단독은 70건 중 25건을 놓쳤다. 놀랍게도 **우회 표기는 잡으면서 정자 표기를
 * 놓치는** 쪽이 많다.
 *
 * | 입력 | korcen |
 * |---|---|
 * | `시발` · `시1발` · `ㅅㅂ` · `ㅄ` · `씨빨` · `급식충` · `한남충` | ✅ 잡는다 |
 * | **`씨발`** · `빙신` · `개쉐이` · `앰창` · `쌍놈` · `틀딱` · `맘충` | ❌ 놓친다 |
 *
 * ⚠️ **여기를 넓히지 않는다.** 한 줄 더할 때마다 오탐 위험이 는다. 야구 응원 어휘는 일상
 * 대화보다 거칠어서(`개잘한다` · `미쳤네` · `개터졌다` · `처발렸다`) 일반 욕설 사전과
 * 부딪히기 쉽다. **추가할 때는 `profanity.spec.ts` 의 정상 문구 목록을 함께 늘리고
 * 통과를 확인한다.**
 *
 * `ai/server/.../guardrails/prediction_filter.py` 가 AI **출력**에 대해 같은 모양을 쓴다.
 * 이것은 그 사용자 **입력**판이다.
 */
const SUPPLEMENTARY_PATTERNS: readonly RegExp[] = [
  // `씨발` 계열. korcen 은 `시발` 과 `씨빨` 만 잡는다.
  /씨\s*[발빨바벌]/,
  /시\s*[빨벌]/,
  // 숫자 치환 — `팔` 을 `8` 로 쓴다.
  /[시씨]\s*8/,
  // `병신` 변형. korcen 은 `병신` · `ㅂㅅ` 만 잡는다.
  /[븅빙]\s*신/,
  /개\s*[쉐쉑섀]/,
  /니\s*미/,
  /[앰엠]\s*창/,
  /쌍\s*놈/,
  /띠\s*바|뜌\s*발/,
  /틀\s*딱|맘\s*충/,
  /*
    키보드 영타 — 한글 자판 상태를 안 바꾸고 친 것이다.
    `tlqkf` = 시발, `qudtls` = 병신. 이 저장소에서 의미를 가질 다른 뜻이 없다.
  */
  /tlqkf|qudtls/i,
];

/** 구두점·숫자를 지운다. `시.발` · `씨-발` · `병1신` 같은 삽입형 우회를 되돌린다. */
function squash(text: string): string {
  return text.replace(/[\s.\-_~*^0-9]/g, '');
}

/**
 * korcen 을 감싼다.
 *
 * 🔴 **빈 문자열과 공백만 있는 문자열에 korcen 이 예외를 던진다**
 * (`korcen: 확인할 텍스트를 입력해 주세요`). 불린을 돌려줘야 할 함수가 터지면 500 이 된다.
 */
function dictionaryHit(text: string): boolean {
  return text.trim() === '' ? false : check(text);
}

/**
 * 부적절한 표현이 들어 있는지 판정한다.
 *
 * 🔴 **바깥은 이 함수 하나만 안다.** 서비스가 `korcen` 을 직접 부르지 않는 이유는 이 자리가
 * 바뀔 가능성이 높아서다 — 실사용에서 미탐이 거슬리면 원격 모더레이션을 2차 게이트로
 * 얹거나, 반대로 오탐이 심하면 차단 대신 로그만 남기는 쪽으로 후퇴할 수 있다. 그 변경이
 * 서비스로 번지지 않게 한다.
 *
 * 판정 순서는 **정상어 제거 → 사전 → 우회 되돌린 사전 → 보완 패턴** 이다. 정상어를 먼저
 * 지우지 않으면 뒤의 셋이 전부 그 오탐을 물려받는다.
 *
 * @param text 검사할 본문
 * @returns 걸리면 `true`
 */
export function containsProfanity(text: string): boolean {
  if (text.trim() === '') return false;

  let cleaned = text;
  for (const pattern of LEGITIMATE_PATTERNS) {
    cleaned = cleaned.replace(pattern, ' ');
  }

  if (dictionaryHit(cleaned)) return true;

  const squashed = squash(cleaned);
  if (dictionaryHit(squashed)) return true;

  return SUPPLEMENTARY_PATTERNS.some(
    (pattern) => pattern.test(cleaned) || pattern.test(squashed),
  );
}
