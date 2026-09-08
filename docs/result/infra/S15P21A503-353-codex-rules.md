# [S15P21A503-353] Codex 작업 규칙 동기화 결과

- **티켓**: [S15P21A503-353](https://ssafy.atlassian.net/browse/S15P21A503-353) — `[SETUP] Codex 작업 규칙 동기화`
- **브랜치**: `chore/S15P21A503-353-codex-rules`
- **계획서**: [S15P21A503-353-codex-rules.md](../../plan/infra/S15P21A503-353-codex-rules.md)
- **한 줄 결과**: Claude Code용 규칙과 Codex용 규칙을 동일한 구조로 맞추고, Codex 작업 스킬을 `codex-work-rule`이라는 독립된 이름과 경로로 정리했다.

---

## §0. 규칙 파일과 스킬의 역할

두 에이전트는 같은 저장소 규칙을 서로 다른 경로에서 읽는다.

| 환경 | 항상 읽는 저장소 규칙 | 상황에 따라 읽는 스킬 |
|---|---|---|
| Claude Code | `CLAUDE.md` | `.claude/skills/<skill>/SKILL.md` |
| Codex | `AGENTS.md` | `.agents/skills/<skill>/SKILL.md` |

루트 규칙과 스킬의 공통 내용은 같아야 하지만, 파일명·에이전트명·작업 스킬명은 환경에 맞게
달라야 한다. 이번 변경은 이 경계를 기준으로 두 환경을 동기화했다.

## §1. 변경 후 구조

```text
S15P21A503/
├── CLAUDE.md
├── AGENTS.md
├── .claude/skills/
│   ├── claude-work-rule/SKILL.md
│   ├── git-convention/SKILL.md
│   └── jira-convention/
│       ├── SKILL.md
│       └── references/issue-links.md
├── .agents/skills/
│   ├── codex-work-rule/SKILL.md       ← 이름과 폴더를 Codex용으로 정리
│   ├── git-convention/SKILL.md
│   └── jira-convention/
│       ├── SKILL.md
│       └── references/issue-links.md
└── docs/
    ├── plan/infra/S15P21A503-353-codex-rules.md
    └── result/infra/S15P21A503-353-codex-rules.md
```

사용자 요구의 `agent.md`는 Codex가 저장소 규칙 파일로 인식하는 공식 이름인 `AGENTS.md`로
적용했다. 별도의 단수 `agent.md`는 만들지 않았다.

## §2. 파일별 변경

### 2-1. `CLAUDE.md`

`AGENTS.md`에만 반영돼 있던 저장소 공통 문서 두 개를 Claude Code 쪽에도 추가했다.

- `docs/design_priority.md` — 설계 문서 우선순위의 정본 SSOT
- `docs/comment_convention.md` — 코드 주석 컨벤션

두 참조는 기존 티켓에서 의도적으로 추가된 규칙이므로 Codex 쪽에서 삭제하지 않고 Claude Code
쪽으로 동기화했다. 그 결과 에이전트 고유 명칭을 제외한 두 루트 규칙 파일의 내용이 같아졌다.

### 2-2. `AGENTS.md`

작업 절차 스킬 이름을 `Codex-work-rule`에서 `codex-work-rule`로 바꿨다. 스킬 생성 규칙의
소문자 kebab-case와 실제 폴더명을 일치시키기 위한 변경이다.

### 2-3. `.agents/skills/codex-work-rule/SKILL.md`

기존 `.agents/skills/claude-work-rule/` 경로를 `.agents/skills/codex-work-rule/`로 옮기고
frontmatter의 `name`도 `codex-work-rule`로 맞췄다.

절차 본문은 Claude Code용 `claude-work-rule`을 기준으로 유지했다. 다음 세 항목만 환경에 맞게
다르다.

| Claude Code | Codex |
|---|---|
| `claude-work-rule` | `codex-work-rule` |
| `Claude` | `Codex` |
| `CLAUDE.md` | `AGENTS.md` |

### 2-4. 나머지 스킬

`git-convention`, `jira-convention`, `references/issue-links.md`는 이미 정상적으로 대응하고 있어
수정하지 않았다. `jira-convention`의 에이전트 안전장치 문장에서만 의도적으로 `Claude`와
`Codex`가 다르다.

## §3. 검증 결과

| 검증 | 결과 |
|---|---|
| `quick_validate.py` — `codex-work-rule` | 통과 (`Skill is valid!`) |
| `quick_validate.py` — `git-convention` | 통과 (`Skill is valid!`) |
| `quick_validate.py` — `jira-convention` | 통과 (`Skill is valid!`) |
| 루트 규칙의 에이전트별 토큰 정규화 비교 | 동일 |
| 작업 스킬의 에이전트별 토큰 정규화 비교 | 동일 |
| Jira 스킬의 에이전트명 정규화 비교 | 동일 |
| Git 스킬 원문 비교 | 동일 |
| Jira 링크 참고 문서 원문 비교 | 동일 |
| 변경 문서의 저장소 내부 링크 검사 | 누락 0건 |
| `git diff --check` | 통과 |

스킬 검증기는 Windows 기본 인코딩으로 실행하면 한글 UTF-8 파일을 읽지 못하므로 Python UTF-8
모드로 실행했다.

```powershell
uv run --with pyyaml -- python -X utf8 `
  C:\Users\SSAFY\.codex\skills\.system\skill-creator\scripts\quick_validate.py `
  .\.agents\skills\codex-work-rule
```

변경 대상은 Markdown 기반 규칙과 스킬뿐이다. 애플리케이션 코드나 TypeScript 설정을 바꾸지
않았으므로 `pnpm lint`와 `pnpm typecheck`는 실행하지 않았다.

## §4. 아직 안 끝난 것과 남은 위험

- 현재 세션은 시작 시점의 스킬 목록을 유지할 수 있다. 새 이름 `codex-work-rule`의 자동 발견은
  커밋된 브랜치를 사용하는 새 세션에서 최종 확인할 필요가 있다. 파일 구조와 frontmatter 자체는
  공식 검증기를 통과했다.
- 두 환경의 규칙을 자동 생성하는 도구는 추가하지 않았다. 앞으로 공통 규칙을 바꿀 때는
  `CLAUDE.md`와 `AGENTS.md`, `.claude/skills`와 `.agents/skills`를 함께 갱신해야 한다.
- Jira 티켓은 MR이 머지될 때까지 `진행 중`으로 유지한다.
