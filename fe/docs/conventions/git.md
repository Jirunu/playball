# Git Convention

## 브랜치 전략

```text
main
└── develop
    ├── feature/*
    ├── bugfix/*
    ├── hotfix/*
    ├── docs/*
    └── chore/*
```

- `main`: 배포 가능한 안정 버전
- `develop`: 개발 통합 브랜치
- `feature/*`: 신규 기능 개발
- `bugfix/*`: 일반 버그 수정
- `hotfix/*`: 운영 또는 `main` 기준 긴급 버그 수정
- `docs/*`: 문서 변경
- `chore/*`: 설정, 의존성, CI 등 유지보수 작업

## 브랜치 네이밍

브랜치 이름은 다음 형식을 사용한다.

```text
<type>/<JIRA-KEY>-<short-description>
```

예시:

```text
feature/S15P11A503-23-oauth-login
bugfix/S15P11A503-81-token-expiration
hotfix/S15P11A503-105-login-failure
docs/S15P11A503-17-readme
```

- 작업 성격에 맞는 브랜치 prefix를 사용한다.
- Jira 이슈 키를 반드시 포함한다.
- 기능 설명은 짧고 명확하게 작성한다.
- 기능 설명에는 영문 소문자와 하이픈(`-`)만 사용한다.

## Merge 전략

- PR은 Merge Commit 방식으로 병합한다.
- 기능 단위의 브랜치와 변경 이력을 보존한다.
- 일반 작업은 `develop`으로 병합한다.
- 배포 또는 시연 시 `develop`을 `main`으로 병합한다.
- `hotfix`는 `main` 병합 후 동일 변경을 `develop`에도 반영한다.

## Branch Protection

`main`, `develop` 브랜치에는 다음 규칙을 적용한다.

- 직접 push를 금지한다.
- PR을 통해서만 병합할 수 있다.
- CI가 성공해야 한다.
- 최소 1명의 파트장 리뷰 및 승인이 필요하다.
- conflict가 없어야 한다.
- PR 작성자는 자신의 PR을 승인하거나 병합할 수 없다.

## Commit Convention

### Commit prefix

- `feat`: 새로운 기능
- `fix`: 버그 수정
- `refactor`: 기능 변경 없는 코드 개선
- `docs`: 문서 수정
- `test`: 테스트 추가 또는 수정
- `chore`: 설정, 의존성, 기타 유지보수

### Commit message

```text
<type>: [<JIRA-KEY>] <변경 내용>
```

예시:

```text
feat: [S15P11A503-23] OAuth 로그인 구현
fix: [S15P11A503-81] 토큰 만료 처리 오류 수정
docs: [S15P11A503-17] 실행 방법 문서 추가
```

- 하나의 커밋은 하나의 목적만 가진다.
- `수정`, `test`, `WIP`처럼 의미 없는 메시지는 사용하지 않는다.
- PR 병합 전 불필요한 커밋은 정리한다.

## Pull Request 규칙

### PR 생성 기준

- Jira 이슈 하나당 PR 하나를 원칙으로 한다.
- 기능 범위가 크면 Jira task와 PR을 나눈다.
- 최종 PR 작성 직전에 `pnpm lint`와 `pnpm typecheck`를 각각 한 번 실행한다. 작업 중에는 반복 실행하지 않는다.
- 리뷰가 가능한 상태가 되면 PR을 생성하고 이슈를 `IN REVIEW`로 변경한다.

### PR 제목

```text
[S15P11A503-23] OAuth 로그인 구현
```

### PR template

```markdown
## 관련 Issue
- Closes S15P11A503-23

## 작업 내용
- 구현한 기능 또는 수정한 문제를 작성합니다.

## 주요 변경 사항
- 변경된 API, DB, 화면, 설정 등을 작성합니다.

## 테스트
- [ ] 단위 테스트 통과
- [ ] 빌드 통과
- [ ] 최종 PR 작성 직전 린트 및 타입체크 1회 통과
- [ ] 수동 테스트 완료

```

### Merge 조건

- 담당 파트장의 리뷰 및 승인 완료
- CI 성공
- conflict 없음
- 최소 단위 테스트 통과
- 필요 문서 갱신 완료
