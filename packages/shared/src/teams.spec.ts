import { KBO_TEAMS } from './teams';

// 값 목록을 손으로 적는 파일이라 복붙 사고가 난다. 타입은 그걸 못 막는다 —
// 중복된 code 는 유니온에서 합쳐져 컴파일 오류가 나지 않고, `.find()` 가 앞엣것만
// 돌려주는 바람에 뒤엣 팀은 영원히 안 걸린다.
//
// 컬럼 폭 검사는 `statuses.spec.ts` 의 표가 한다. 표를 두 벌로 나누지 않는다.

describe('KBO_TEAMS', () => {
  it('10개다', () => {
    expect(KBO_TEAMS).toHaveLength(10);
  });

  it('code 가 중복되지 않는다', () => {
    const codes = KBO_TEAMS.map((team) => team.code);

    expect(new Set(codes).size).toBe(codes.length);
  });

  it('name 이 중복되지 않는다', () => {
    const names = KBO_TEAMS.map((team) => team.name);

    expect(new Set(names).size).toBe(names.length);
  });
});
