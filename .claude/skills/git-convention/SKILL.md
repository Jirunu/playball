---
name: git-convention
description: S15P21A503 저장소의 Git 컨벤션(브랜치 네이밍, 커밋 메시지, MR, 머지 전략, 브랜치 보호)을 적용한다. 브랜치를 만들거나 이름을 정할 때, 커밋 메시지를 작성할 때, MR/PR을 만들거나 제목을 정할 때, 머지·리베이스·푸시를 하기 전에 반드시 사용한다. "브랜치 파줘", "커밋해줘", "커밋 메시지", "MR 올려줘", "PR 만들어줘", "머지해도 돼?", "이 작업 시작할게" 같은 요청에서 사용한다. 코드 변경 작업을 시작할 때도 브랜치 규칙 확인을 위해 사용한다.
---

# Git Convention (S15P21A503)

원본: [`docs/git_convention.md`](../../../docs/git_convention.md). 규칙이 바뀌면 **원본을 고치고 이 skill을 함께 갱신**한다.

## 1. 브랜치를 만들 때

**`feature` · `bugfix` · `docs` · `chore`는 `develop`에서, `hotfix`는 `master`에서 딴다.** 형식:

```
<type>/<JIRA-KEY>-<short-description>
```

| type | 언제 |
|---|---|
| `feature` | 신규 기능 개발 |
| `bugfix` | 일반 버그 수정 |
| `hotfix` | 운영 또는 `master` 기준 긴급 수정 |
| `docs` | 문서 변경 |
| `chore` | 설정, 의존성, CI 등 유지보수 |

```bash
git switch develop && git pull
git switch -c feature/S15P21A503-23-oauth-login
```

- Jira 이슈 키를 **반드시** 포함한다. 티켓이 없으면 브랜치를 만들기 전에 `jira-convention` skill로 티켓부터 만든다.
- 설명은 **영문 소문자와 하이픈만** 쓴다. 짧고 명확하게.
- ⚠️ 원격에 컨벤션에 없는 prefix가 섞여 있다 — `feat/` 4개, `fix/` 1개. 컨벤션은 `feature/`와 `bugfix/`다. 새 브랜치는 컨벤션 표대로 만든다.
- ⚠️ 원본 문서의 브랜치 트리는 `hotfix/*`를 `develop` 아래에 그리면서 "`master` 기준 긴급 수정"이라고도 한다. 실제로 `develop`에서 딴 hotfix를 `master`로 머지하면 미배포 커밋이 딸려 가므로, **hotfix는 `master`에서 딴다.** 이 모순은 원본 문서 정리가 필요한 사항이다.

## 2. 커밋할 때

```
<type>: [<JIRA-KEY>] <변경 내용>
```

type: `feat` · `fix` · `refactor` · `docs` · `test` · `chore`
(브랜치 prefix와 다르다 — 브랜치는 `feature/`, 커밋은 `feat:`)

```
feat: [S15P21A503-23] OAuth 로그인 구현
fix: [S15P21A503-81] 토큰 만료 처리 오류 수정
docs: [S15P21A503-17] 실행 방법 문서 추가
```

- **하나의 커밋은 하나의 목적만** 가진다.
- `수정`, `test`, `WIP` 같은 의미 없는 메시지를 쓰지 않는다.
- 포맷만 바뀐 diff를 기능 변경과 섞지 않는다.
- **MR 병합 전 불필요한 커밋은 정리한다.**
- 커밋 전 `git status`와 staged diff를 확인한다. `.env`·비밀값·생성물·임시 파일·별도 lockfile이 staged되지 않았는지 본다.
- **사용자가 요청하지 않은 커밋·push는 하지 않는다.**

## 3. MR을 만들 때

**제목**

```
[S15P21A503-23] OAuth 로그인 구현
```

**본문**: 저장소의 [`.gitlab/merge_request_templates/default.md`](../../../.gitlab/merge_request_templates/default.md)가 MR 생성 화면에서 자동으로 채워진다. 그 항목을 채운다. 템플릿을 다른 곳에 복사해 두지 않는다.

**생성 전 체크리스트**

- [ ] Jira 이슈 1개당 MR 1개인가? (범위가 크면 Task와 MR을 나눈다)
- [ ] `pnpm lint`와 `pnpm typecheck`를 **각각 한 번** 실행했는가? (작업 중 반복 실행 금지)
- [ ] 리뷰 가능한 상태인가?
- [ ] Jira 티켓 상태를 갱신했는가?

> ⚠️ 컨벤션 문서는 MR 생성 시 `IN REVIEW`로 옮기라고 하지만, **현재 프로젝트 워크플로에는 `IN REVIEW` 상태가 없다** (`해야 할 일` / `진행 중` / `완료`뿐). 상태를 추가하기 전까지는 머지될 때까지 `진행 중`으로 두고, 머지 후 `완료`로 바꾼다.

## 4. 머지할 때

- **Merge Commit 방식**으로 병합한다. 기능 단위 브랜치와 변경 이력을 보존한다.
- ⚠️ **GitLab의 Squash commits 기본값이 켜져 있다.** 병합 화면에서 **Squash 체크를 반드시 해제**한다. 그대로 두면 커밋이 하나로 합쳐져 규칙이 깨진다.
  (근본 해결: Settings › Merge requests › Squash commits › *Do not allow* 또는 *Off by default*)
- 일반 작업은 `develop`으로, 배포·시연 시 `develop`을 `master`로 병합한다.
- `hotfix`는 `master` 병합 후 **동일 변경을 `develop`에도 반영**한다.

**머지 조건 — 전부 충족해야 한다**

- 담당 파트장의 리뷰 및 승인 완료
- CI 성공
- conflict 없음
- 최소 단위 테스트 통과
- 필요 문서 갱신 완료

## 5. 브랜치 보호 (`master`, `develop`)

- 직접 push 금지 — PR로만 병합한다
- CI 성공 필수
- 파트장 1명 이상의 리뷰·승인 필요
- conflict 없어야 함
- **PR 작성자는 자신의 PR을 승인하거나 병합할 수 없다**

## 6. 흔한 실수

| 실수 | 바로잡기 |
|---|---|
| 브랜치명에 Jira 키 누락 | 티켓부터 만들고 브랜치명을 다시 짓는다 |
| 커밋 prefix를 `feature:`로 씀 | 커밋은 `feat:`, 브랜치는 `feature/` |
| MR 화면에서 Squash를 켠 채 머지 | 병합 전 체크 해제 |
| `develop`에 직접 커밋 | 브랜치를 파서 옮긴다. 보호 규칙에 걸려 push도 안 된다 |
| 작업 중 lint/typecheck 반복 실행 | MR 직전 한 번만 |
