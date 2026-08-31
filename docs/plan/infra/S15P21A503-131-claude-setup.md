# [S15P21A503-131] Claude Code 작업 규칙 정비 작업 계획

- **티켓**: [S15P21A503-131](https://ssafy.atlassian.net/browse/S15P21A503-131)
- **브랜치**: `chore/S15P21A503-131-claude-setup` (이미 생성·체크아웃됨)
- **담당**: 이정태
- **완료 기준**: ① 루트 `CLAUDE.md`가 이 저장소에 맞게 한글로 정리되어 있고, ② 티켓 작업 절차가 `claude-work-rule` skill로 등록되어 Claude가 매 티켓마다 같은 절차를 밟는다.

> ⚠️ 이 세션에는 Jira 연동(MCP)이 붙어 있지 않다. 티켓 제목·에픽·상태를 코드로 확인하거나
> 상태를 `진행 중`으로 바꾸는 일을 Claude가 직접 할 수 없다. **티켓 상태 변경은 담당자가 직접** 한다.

---

## 1. 왜 이 작업이 필요한가

이 저장소는 폴더마다 규칙이 다르다. `ai/`는 uv/conda, 나머지는 루트 pnpm workspace다.
파트도 5개(FE / BE / AI / 블록체인 / 인프라)로 나뉘어 있어서, 에이전트가 맥락 없이 손대면
**남의 파트를 건드리거나 워크스페이스를 오염시키는 사고**가 난다.

그래서 두 가지가 필요하다.

1. **무엇을 지켜야 하는가** → 루트 `CLAUDE.md` (저장소 규칙)
2. **어떤 순서로 일하는가** → `claude-work-rule` skill (티켓 단위 작업 절차)

1번은 현재 브랜치에 초안이 이미 있다(미커밋). 다만 초안은 *저장소 규칙*만 담고 있고,
**"코드를 쓰기 전에 어떻게 생각할 것인가"**(가정 명시 · 단순함 우선 · 최소 변경 · 검증 가능한 목표)는
빠져 있다. 이번 작업에서 그 부분을 채운다.

2번은 지금까지 매 티켓마다 사람이 말로 반복해 온 절차다(계획서 먼저 → 확인 → 구현 → 결과 문서).
skill로 등록해 두면 티켓을 시작할 때 자동으로 로드되어 매번 같은 절차가 나온다.

---

## 2. 현재 상태

| 파일 | 상태 |
|---|---|
| `CLAUDE.md` | 초안 존재 (untracked, 121줄) — 절차·개요·절대 규칙·폴더별 도구·문서 지도·파트별 불변식 |
| `.claude/skills/git-convention/SKILL.md` | 존재 (untracked) |
| `.claude/skills/jira-convention/SKILL.md` | 존재 (untracked) |
| `.claude/skills/claude-work-rule/` | **없음 — 이번에 만든다** |
| `docs/handoff/` | 작업 도중 담당자가 **삭제**했다. 아직 확정되지 않은 사항이므로 CLAUDE.md에 남은 참조 4곳을 **내용 반영 없이 삭제**한다 |

---

## 3. 무엇을 할 것인가

### 3-1. `CLAUDE.md` — 작업 원칙 섹션 추가

첨부된 범용 `CLAUDE.md`의 4개 원칙을 이 저장소 맥락으로 옮겨 한글로 넣는다.
기존 섹션 구조(0~7번)는 **그대로 두고**, 새 섹션을 하나 끼워 넣는다.

| 원본 원칙 | 이 저장소에서의 의미 |
|---|---|
| Think Before Coding | 가정을 말로 꺼낸다. 해석이 갈리면 고르지 말고 물어본다. 불분명하면 무엇이 헷갈리는지 이름 붙여 묻는다 |
| Simplicity First | 요청받지 않은 기능·추상화·설정 옵션·불가능한 예외 처리 금지. 새 의존성은 기존 도구로 안 될 때만 |
| Surgical Changes | 인접 코드·주석·포맷을 "개선"하지 않는다. 내 변경이 만든 미사용 import만 치운다. 남의 파트 dead code는 보고만 |
| Goal-Driven Execution | "검증 어떻게 할지"를 먼저 정한다. 다단계 작업은 `단계 → 검증` 형태로 계획을 먼저 적는다 |

- 원본의 **Tradeoff 문구**("사소한 작업에는 판단해서 쓴다")도 함께 옮긴다. 안 옮기면 오탈자 수정 하나에도 계획서를 쓰게 된다.
- 기존 2번 "절대 규칙"과 겹치는 항목(요청 범위 한정, 임시 파일 금지, 새 의존성)은 **중복해서 쓰지 않고** 새 섹션에서 참조만 한다.

### 3-2. `.claude/skills/claude-work-rule/SKILL.md` — 신규

`claude_ticket_template.md`의 절차를 skill로 만든다. 담을 내용:

1. Jira 티켓 확인 → 상태 `진행 중` (Jira 연동 없으면 담당자에게 요청)
2. `git-convention` skill 로드 → 브랜치 생성 후 switch
3. **`docs/plan/<파트>/<티켓키>-<핵심작업내용>.md` 작성 → 사용자 확인 → 그 다음 코드 작업**
4. 구현
5. `docs/result/<파트>/<티켓키>-<핵심작업내용>.md` 작성 — **처음 보는 사람 기준, 구조 먼저 설명하고 그다음 코드**
6. 커밋 시 `Co-Authored-By` 트레일러를 넣지 않는다
7. 사용자 결정이 필요한 지점에서는 멈추고 물어본다

기존 `git-convention` / `jira-convention` skill과 **내용을 복제하지 않는다.** 절차의 해당 지점에서
그 skill을 로드하라고 가리키기만 한다 (규칙이 두 곳에 복사되면 반드시 어긋난다).

파일명 규칙(`<티켓키>-<핵심작업내용>.md`)과 파트 폴더는 이미 `docs/plan/<파트>/`에 자리잡은
관례를 그대로 따른다.

---

## 4. 검증

코드 변경이 아니라 문서·설정 변경이므로 lint/typecheck 대상이 아니다.

| 단계 | 검증 |
|---|---|
| CLAUDE.md 수정 | 문서 내 상대경로 링크가 실제 파일을 가리키는지 확인 |
| skill 생성 | frontmatter(`name` / `description`)가 기존 두 skill과 같은 형식인지 확인 |
| skill 인식 | `/context` 또는 새 세션에서 skill 목록에 뜨는지 확인 (세션 재시작 필요할 수 있음) |
| 커밋 전 | `git status`로 이 티켓 범위 파일만 staged되었는지 확인 |

---

## 5. 하지 않을 것

- 다른 파트 문서·소스 수정
- 기존 `git-convention` / `jira-convention` skill 내용 수정
- `docs/git_convention.md` · `docs/jira_convention.md` 원본 수정
- 브랜치 push · MR 생성 (요청받은 뒤에 한다)

---

## 6. 확정된 결정 (사용자 확인 완료)

1. **skill 이름은 `claude-work-rule`** — 기존 `git-convention` · `jira-convention`과 같은 kebab-case로 맞춘다.
   (요청은 `claude_work_rule`이었으나, Claude Code skill 이름 규약이 하이픈 기준이라 언더스코어는 인식되지 않을 여지가 있다.)
2. **CLAUDE.md는 새 섹션 추가 방식** — 기존 0~7번 구조를 보존하고 `## 2. 작업 원칙`을 끼워 넣는다. 이하 번호는 하나씩 밀린다.
3. **계획서·결과 문서는 `docs/plan/infra/` · `docs/result/infra/`** — 이 티켓은 특정 파트가 아니라
   저장소 전체에 걸리는 공통 작업이라 `blockchain/`이 아니라 인프라 폴더에 둔다.

### 남은 확인 사항

- Jira 131번 티켓의 정확한 제목은 확인하지 못했다. `claude mcp list`에서는 Atlassian Rovo 서버가
  `✔ Connected`로 나오지만, **이 세션의 도구 목록에는 Jira 도구가 로드되어 있지 않다.**
  MCP 도구 스키마는 세션 시작 시점에 잡히므로 `/mcp` 재연결 또는 세션 재시작이 필요하다.
  결과 문서에도 같은 한계를 적어 둔다.
