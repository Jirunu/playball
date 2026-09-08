# [S15P21A503-353] Codex 작업 규칙 동기화 계획

- **티켓**: [S15P21A503-353](https://ssafy.atlassian.net/browse/S15P21A503-353) — `[SETUP] Codex 작업 규칙 동기화`
- **브랜치**: `chore/S15P21A503-353-codex-rules`
- **담당**: 이정태
- **상위 에픽**: [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) — `[DEV] 개발 관련 기본 세팅 준비`
- **완료 기준**: 두 환경의 공통 규칙이 동기화되고, 도구별 명칭과 참조 경로만 명확히 구분되며, 관련 계획·결과 문서가 작성된다.

---

## 1. 왜 이 작업이 필요한가

Claude Code는 루트 `CLAUDE.md`와 `.claude/skills/`를 사용하고, Codex는 루트 `AGENTS.md`와
`.agents/skills/`를 사용한다. 한쪽에만 저장소 작업 규칙이 있으면 같은 저장소에서도 사용하는
에이전트에 따라 Jira·브랜치·계획서·커밋 절차가 달라질 수 있다.

Codex용 파일은 과거 커밋 `2b64c67`에서 이미 추가됐지만, 당시 관련 없는 Jira 티켓
`S15P21A503-173`의 커밋에 포함됐다. 이후 `AGENTS.md`만 갱신된 공통 문서 참조도 있어서 현재 두
환경은 완전한 대응 관계가 아니다. 이번 티켓에서는 기존 산출물을 지우고 다시 만드는 대신,
현재 상태를 기준으로 명칭·경로·공통 규칙의 차이만 정리한다.

## 2. 현재 상태

| Claude Code | Codex | 상태 |
|---|---|---|
| `CLAUDE.md` | `AGENTS.md` | 본문 대부분 동일. 에이전트명·작업 스킬명 외에 공통 문서 참조 2건이 다름 |
| `.claude/skills/claude-work-rule/` | `.agents/skills/claude-work-rule/` | 내용은 Codex용으로 바뀌었지만 Codex 쪽 폴더명이 여전히 `claude-work-rule` |
| `.claude/skills/git-convention/` | `.agents/skills/git-convention/` | 동일 |
| `.claude/skills/jira-convention/` | `.agents/skills/jira-convention/` | 에이전트 안전장치의 `Claude`/`Codex` 표현만 다름 |
| Jira 링크 참고 문서 | Jira 링크 참고 문서 | 동일 |

추가로 확인한 사항:

- Codex가 자동 인식하는 루트 파일명은 사용자가 표현한 단수 `agent.md`가 아니라 **`AGENTS.md`**다.
  따라서 별도의 `agent.md`는 만들지 않는다.
- `AGENTS.md`에는 `docs/design_priority.md`와 `docs/comment_convention.md`가 있으나 `CLAUDE.md`에는
  없다. 두 문서는 각각 기존 티켓의 의도 있는 변경으로 추가됐으므로 단순 삭제하면 회귀가 된다.
- `ai/CLAUDE.md`는 AI 파트의 상세 규칙이다. 루트 `AGENTS.md`가 AI 작업 시 이 파일을 읽도록
  명시하고 있으므로 이번 범위에서 `ai/AGENTS.md`를 중복 생성하지 않는다.

## 3. 무엇을 할 것인가

### 3-1. 루트 규칙 파일의 공통 내용 동기화

- `CLAUDE.md`와 `AGENTS.md`의 구조와 공통 규칙을 맞춘다.
- 에이전트별로 달라야 하는 값만 유지한다.
  - 파일 제목: `CLAUDE.md` / `AGENTS.md`
  - 실행 주체: `Claude Code` / `Codex`
  - 작업 스킬: `claude-work-rule` / `codex-work-rule`
- 기존 공통 규칙인 `docs/design_priority.md`와 `docs/comment_convention.md` 참조는 보존한다.
  이를 위해 두 참조가 빠진 `CLAUDE.md` 쪽을 보완하는 안을 기본안으로 삼는다.

### 3-2. Codex 작업 스킬 명칭 정리

- `.agents/skills/claude-work-rule/`를 `.agents/skills/codex-work-rule/`로 옮긴다.
- frontmatter의 `name`을 기존 `Codex-work-rule`에서 `codex-work-rule`로 바꿔 폴더명과
  kebab-case 규칙을 일치시킨다.
- `AGENTS.md`의 스킬 참조도 `codex-work-rule`로 맞춘다.
- 본문의 실제 절차는 Claude용 원본을 기준으로 유지하고 다음 도구별 표현만 다르게 둔다.
  - `Claude` → `Codex`
  - 루트 규칙 참조 `CLAUDE.md` → `AGENTS.md`

### 3-3. 나머지 스킬 대응 관계 검증

- `git-convention`은 두 디렉터리의 내용이 같은지 확인한다.
- `jira-convention`은 에이전트명 외의 내용이 같은지 확인한다.
- `references/issue-links.md`가 같은지 확인한다.
- 불일치가 발견되면 원본 컨벤션 문서를 기준으로 이 티켓 범위 안에서 필요한 쪽만 맞춘다.

### 3-4. 결과 문서 작성

- `docs/result/infra/S15P21A503-353-codex-rules.md`를 작성한다.
- 처음 보는 사람이 Claude/Codex 규칙 파일과 스킬의 대응 관계를 이해할 수 있도록 구조를 먼저
  설명하고, 이후 파일별 변경과 검증 결과를 기록한다.

## 4. 검증

| 단계 | 확인 방법 |
|---|---|
| 루트 규칙 동기화 | 에이전트별 토큰을 정규화한 뒤 `CLAUDE.md`와 `AGENTS.md`의 나머지 diff가 없는지 확인 |
| 작업 스킬 동기화 | `Claude`/`Codex`, `CLAUDE.md`/`AGENTS.md`, 스킬명 차이를 제외한 본문이 같은지 확인 |
| 공용 스킬 동기화 | `git diff --no-index`로 `git-convention`, `jira-convention`, 참고 문서를 비교 |
| 링크 유효성 | 변경 문서의 저장소 내부 상대경로가 실제 파일을 가리키는지 확인 |
| 변경 범위 | `git status`와 `git diff`에서 이번 티켓 파일만 변경됐는지 확인 |
| 정적 검사 | 문서·스킬 파일만 변경하므로 `pnpm lint`와 `pnpm typecheck`는 실행 대상이 아님을 결과 문서에 기록 |

## 5. 하지 않을 것

- 애플리케이션 코드, 스마트 컨트랙트, 환경 변수 파일 수정
- `docs/git_convention.md`와 `docs/jira_convention.md`의 정책 변경
- `ai/CLAUDE.md`를 복제한 `ai/AGENTS.md` 추가
- 규칙 동기화 자동화 스크립트나 새 의존성 추가
- 사용자 허락 전 커밋·push·MR 생성

## 6. 열린 질문

`AGENTS.md`에만 있는 `docs/design_priority.md`와 `docs/comment_convention.md` 참조를 어떻게 처리할지
결정이 필요하다.

- **기본안(권장)**: 두 참조는 기존 티켓에서 추가된 유효한 저장소 공통 규칙이므로 유지하고,
  `CLAUDE.md`에도 추가해 양쪽을 동기화한다.
- 대안: `CLAUDE.md`를 엄격한 단일 원본으로 보고 `AGENTS.md`에서 두 참조를 제거한다. 다만 기존
  변경 의도를 되돌리고 Codex가 정본 설계 문서·주석 컨벤션을 놓칠 수 있다.

사용자 확인 후 선택한 방향으로 구현한다.
