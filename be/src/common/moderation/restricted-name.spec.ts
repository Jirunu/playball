import {
  assertNameAllowed,
  findNameViolation,
  isNameAllowed,
} from './restricted-name';

/**
 * 아이디·닉네임 사용 금지어 판정 (S15P21A503-861).
 *
 * ## 🔴 오탐의 대가가 댓글보다 크다
 *
 * `profanity.spec.ts` 도 오탐 방어가 본체지만 무게가 다르다. 댓글 오탐은 **그 문장만** 못
 * 쓰고 고쳐 쓰면 되는데, 이름 오탐은 **그 사람이 계정을 못 만드는 것**이다. 그리고 아이디는
 * 가입 후 바꾸는 경로가 없다 — 오탐으로 막힌 아이디는 배포해야 풀린다.
 *
 * 그래서 사칭어를 포함 검사가 아니라 **접두사 일치**로 두었고, 아래 `통과` 목록이 그 선택을
 * 고정한다. **목록을 넓힐 때는 이 목록을 먼저 늘리고 통과를 확인한다.**
 *
 * ## 댓글 스펙에서 문맥 의존 항목은 가져오지 않았다
 *
 * `경기 시 발생한`·`우천 시 발권 취소`·`시발점` 은 **문장이라야 정상**인 것들이다. 이름에는
 * 문맥이 없어서, 8자짜리 이름으로 `시발점` 을 고르는 사람이 "출발점" 을 뜻할 확률보다
 * 필터를 비껴가려는 확률이 높다. 통과를 스펙으로 박으면 그것이 공식적으로 뚫린 자리가 된다.
 */
describe('findNameViolation', () => {
  describe('운영 주체 사칭어를 막는다', () => {
    describe('🔴 접두사라서 뒤에 뭘 붙여도 걸린다', () => {
      it.each([
        'admin',
        'admin09',
        'adminlee',
        '관리자',
        '관리자1',
        '관리팀',
        '운영자',
        '운영팀',
        '운영진',
        '고객센터',
        '고객지원',
        '공식계정',
        '공식운영자',
        '시스템',
        '시스템알림',
        'official',
        'officialteam',
        'system',
        'root',
      ])('%s', (name) => expect(findNameViolation(name)).toBe('IMPERSONATION'));
    });

    /*
      읽는 사람에게 같은 이름이면 같게 본다. 비교 전에 소문자로 바꾸고 영문자·숫자·한글이
      아닌 글자를 버린다 — S15P21A503-819 의 FE 규칙과 같은 식이다.
    */
    describe('대소문자·기호·공백으로 비껴가지 못한다', () => {
      it.each([
        'ADMIN',
        'Admin09',
        '_admin_',
        'a d m i n',
        '관 리 자',
        '.운영자.',
      ])('%s', (name) => expect(findNameViolation(name)).toBe('IMPERSONATION'));
    });

    /*
      🔴 접두사로 두면 정상 이름을 데려가는 항목들이다. `gm` 은 `gmail`·`gmarket` 을,
      `master` 는 `mastermind`·`masterpiece` 를 데려간다.
    */
    describe('완전 일치일 때만 걸린다', () => {
      it.each(['gm', 'GM', 'master', 'Master', 'staff'])('%s', (name) =>
        expect(findNameViolation(name)).toBe('IMPERSONATION'),
      );

      it.each(['gmail', 'gmarket', 'mastermind', 'masterpiece', 'staffing'])(
        '🔴 뒤에 뭐가 붙으면 통과한다: %s',
        (name) => expect(findNameViolation(name)).toBeNull(),
      );
    });
  });

  /*
    🔴 **여기가 이 파일의 존재 이유다.** 아래 이름이 막히면 그 사람은 가입을 못 한다.
  */
  describe('🔴 정상 이름을 막지 않는다', () => {
    /*
      넷 다 **포함 검사였으면 죽었을** 이름이다. `admin` 은 `admiral`·`badminton` 을,
      `gm` 은 `gmail`·`gmarket` 을 데려간다. 이 네 줄이 §접두사·§완전일치 선택을 고정한다.
    */
    describe('포함 검사였으면 죽었을 이름', () => {
      it.each(['admiral', 'badminton', 'gmail', 'gmarket'])('%s', (name) =>
        expect(findNameViolation(name)).toBeNull(),
      );
    });

    describe('평범한 아이디·닉네임', () => {
      it.each([
        'yebin1',
        'dohyun',
        'supporter',
        '두산팬',
        '한화이글스',
        '직관러',
        '야구왕',
        '불펜방화범',
      ])('%s', (name) => expect(findNameViolation(name)).toBeNull());
    });

    /*
      욕설 사전이 글자 모양만 보고 잡을 수 있는 정상 야구 용어다. 지금은 통과하지만,
      `profanity.ts` 의 보완 패턴을 넓히면 여기가 먼저 깨진다.
    */
    describe('욕설처럼 보이는 정상 야구 용어', () => {
      it.each(['병살타', '폭투', '빈볼', '사구', '개잘한다'])('%s', (name) =>
        expect(findNameViolation(name)).toBeNull(),
      );
    });
  });

  describe('욕설을 막는다', () => {
    it.each(['씨발', 'ㅅㅂ', '병신', '좆같네', '시1발'])('%s', (name) =>
      expect(findNameViolation(name)).toBe('PROFANITY'),
    );

    /*
      한글 자판 상태를 안 바꾸고 친 것이다(`tlqkf` = 시발). **아이디는 영숫자라 한글 욕설
      사전이 닿지 않으므로, 아이디에서 실제로 일하는 것은 이 패턴이다.**
    */
    it.each(['tlqkf', 'TLQKF', 'qudtls'])('키보드 영타: %s', (name) =>
      expect(findNameViolation(name)).toBe('PROFANITY'),
    );
  });

  /*
    ⚠️ **알고 받아들이는 오탐이다.** 접두사 일치라 아래 이름들이 함께 막힌다. 정상 이름으로
    쓰일 가능성이 낮다고 보고 넘겼고, 실제로 막혔다는 제보가 오면 그 항목을 `gm` 처럼
    **완전 일치로 내린다.** 지금 동작을 고정해 두어야 그때 무엇이 바뀌는지 보인다.
  */
  describe('⚠️ 함께 막히는 것을 알고 있다', () => {
    it.each(['관리왕', '운영중', '고객님', '공식적인', 'rootkim', 'systema'])(
      '%s',
      (name) => expect(findNameViolation(name)).toBe('IMPERSONATION'),
    );
  });

  /*
    korcen 이 빈 문자열에 예외를 던지므로 `containsProfanity` 의 가드가 살아 있는지 함께 본다.
    빈 값 자체는 DTO 의 길이 검사가 막는다 — 여기서는 터지지 않는 것만 확인한다.
  */
  describe('빈 입력에 던지지 않는다', () => {
    it.each(['', '   '])('%j', (name) =>
      expect(findNameViolation(name)).toBeNull(),
    );
  });
});

describe('isNameAllowed', () => {
  it('통과하면 true 다', () => expect(isNameAllowed('yebin1')).toBe(true));
  it('사칭어면 false 다', () => expect(isNameAllowed('admin09')).toBe(false));
  it('욕설이면 false 다', () => expect(isNameAllowed('tlqkf')).toBe(false));
});

/**
 * 🔴 **문장을 글자 그대로 고정한다.**
 *
 * FE 가 서버 `message` 를 가공 없이 화면에 그린다(`fe/src/app/api/errorView.ts`). 그래서 이
 * 문자열은 내부 값이 아니라 **사용자가 읽는 문장**인데, 스펙도 e2e 도 `error.code` 만 보고
 * 있어서 아무도 문장을 읽지 않았다 — 그 사이 `다른 닉네임를` 이 초록불 아래를 지나갔다.
 *
 * 여기서 보는 것은 셋이다. **조사**(받침에 따라 갈린다) · **말투**(화면과 같은 `~예요`체) ·
 * **칸 이름**(네 문장 모두 어느 칸인지 말한다).
 */
describe('assertNameAllowed 의 거절 문구', () => {
  function messageOf(label: '아이디' | '닉네임', value: string): string {
    try {
      assertNameAllowed(label, value);
    } catch (cause) {
      return (cause as Error).message;
    }
    throw new Error(`거절되지 않았다: ${label} = ${value}`);
  }

  it.each([
    [
      '아이디',
      'admin09',
      '운영자로 오해할 수 있는 아이디예요. 다른 아이디를 입력해 주세요.',
    ],
    [
      '닉네임',
      '관리자',
      '운영자로 오해할 수 있는 닉네임이에요. 다른 닉네임을 입력해 주세요.',
    ],
    [
      '아이디',
      'tlqkf',
      '아이디에 쓸 수 없는 표현이 있어요. 다른 아이디를 입력해 주세요.',
    ],
    [
      '닉네임',
      '씨발',
      '닉네임에 쓸 수 없는 표현이 있어요. 다른 닉네임을 입력해 주세요.',
    ],
  ] as const)('%s = %s', (label, value, expected) =>
    expect(messageOf(label, value)).toBe(expected),
  );

  it('통과하는 이름에는 던지지 않는다', () =>
    expect(() => assertNameAllowed('닉네임', '두산팬')).not.toThrow());
});
