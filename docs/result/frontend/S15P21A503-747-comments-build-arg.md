# [S15P21A503-747] 배포 빌드에 `VITE_EVENT_COMMENTS_ADAPTER` 누락 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-747](https://ssafy.atlassian.net/browse/S15P21A503-747) |
| **브랜치** | `fix/S15P21A503-747-comments-build-arg` (`develop` `567ca721` 기준) |
| **담당** | 이현우 |
| **레이블 · SP · 우선순위** | `FE` · 1 · **High** |
| **유형** | 버그 |

**한 줄 결과**: 배포 인자 두 파일에 키를 더해 **빈 번들이 나가는 것을 막았다.** 실측으로
**284KB → 675KB**, 사라졌던 화면이 전부 돌아왔다.

---

## §1. 무슨 일이 있었나

`-724`(이벤트 댓글)가 어댑터 선택자를 추가했다.

```ts
// fe/src/features/event-comments/adapters/eventCommentsAdapter.ts
const adapterName: unknown = import.meta.env.VITE_EVENT_COMMENTS_ADAPTER

if (adapterName !== 'mock' && adapterName !== 'http') {
  throw new Error(`VITE_EVENT_COMMENTS_ADAPTER 값이 올바르지 않습니다: …`)
}
```

키는 `fe/.env.example` 에만 들어갔다. **배포 경로 두 곳에는 없었다.**

| 파일 | 키 | 쓰는 곳 |
|---|---|---|
| `fe/.env.example` | ✅ `=mock` | 로컬 개발 |
| **`infra/compose/fe.build.args`** | 🔴 **없음** | **CI · dev CD · prod CD** |
| **`fe/Dockerfile`** (ARG·ENV) | 🔴 **없음** | **배포 이미지 빌드** |

### 1-1. 🔴 그래서 앱이 통째로 사라졌다

Vite 는 `import.meta.env.VITE_*` 를 **빌드 시점에 인라인**한다. 값이 없으면 위 조건이
`undefined !== 'mock' && undefined !== 'http'` 로 **정적으로 참**이 되고, `throw` 가 확정되어
rollup 이 그 아래 트리를 전부 지운다.

```
배포 인자로 빌드 (수정 전)   284.03 kB
배포 인자로 빌드 (수정 후)   675.78 kB
```

| 문자열 | 수정 전 | 수정 후 |
|---|---|---|
| `포인트 충전` | 🔴 사라짐 | ✅ |
| `회원가입` | 🔴 사라짐 | ✅ |
| `내 베팅` | 🔴 사라짐 | ✅ |
| `응원 구단` | 🔴 사라짐 | ✅ |
| `약관에 동의해주세요` | 🔴 사라짐 | ✅ |

**남아 있던 것은 오류 문구뿐이었다.** `-633` 이 겪은 것과 같은 사고다.

### 1-2. 🔴 `-633` 이 넣은 번들 가드가 이것을 못 잡는다

```bash
# infra/jenkins/run-ci.sh
if ! grep -rqF -- '/api/v1' fe/dist/assets; then … exit 1; fi
```

**표지 문자열 `/api/v1` 이 죽은 번들에도 살아남았다.** 실측으로 확인했다 — 284KB 번들에서
이 검사가 통과한다. 즉 **CI 가 빈 번들을 그대로 통과시킨다.**

`-633` 결과 문서는 이 표지를 *"앱 트리가 사라지면 반드시 함께 사라진다"* 는 근거로 골랐는데,
이번 경우는 사라지지 않았다. **가드 보강은 별도 티켓으로 다룬다** (§4-1).

---

## §2. 무엇을 고쳤나

**두 파일, 키 한 줄씩.** `fe/.env.example` 은 이미 키가 있어 건드리지 않았다.

```diff
# infra/compose/fe.build.args
+ VITE_EVENT_COMMENTS_ADAPTER=http
```
```diff
# fe/Dockerfile
+ ARG VITE_EVENT_COMMENTS_ADAPTER=http
+     VITE_EVENT_COMMENTS_ADAPTER=${VITE_EVENT_COMMENTS_ADAPTER} \
```

`fe.build.args` 에는 **왜 이 줄이 있어야 하는지**를 주석으로 남겼다 — 실측 숫자와 *"CI 가드가
이 경우를 못 잡는다"* 를 함께 적었다. 다음에 키를 하나 더 늘리는 사람이 같은 곳을 빠뜨리지
않게 하는 것이 목적이다.

### 2-1. 값이 왜 `http` 인가

BE 의 댓글 API 는 이미 있다 (`be/src/modules/comments/`, 마이그레이션
`20260917043327_event_comments`). 다른 어댑터와 같은 이유로 배포는 `http` 다.

`.env.example` 은 `mock` 그대로 둔다 — 그 파일은 **로컬 템플릿**이고 다른 어댑터도 전부
`mock` 이다. 세 파일이 맞춰야 하는 것은 **키 목록**이지 값이 아니다.

---

## §3. 검증 결과

CI 와 **같은 방식**으로 확인했다 — `fe.build.args` 의 `VITE_*` 를 export 한 뒤 빌드.

| 항목 | 결과 |
|---|---|
| 배포 인자 빌드 | ✅ 675.78 kB (수정 전 284.03 kB) |
| 번들에 `/api/v1` | ✅ 있음 |
| 번들에 화면 문자열 5종 | ✅ 전부 있음 |

**린트·타입체크는 대상이 아니다** — 소스 코드가 바뀌지 않았다. 설정 두 줄이다.

### 3-1. 🔴 첫 수정에 줄바꿈이 깨진 채로 커밋될 뻔했다

`Dockerfile` 의 `ENV` 이음줄에서 **줄바꿈이 두 글자(`\` + `n`)로 들어가** 한 줄로 붙어 버렸다. 아래처럼 두 항목이 같은 줄에 남았다.

```
    VITE_RAFFLE_EVENTS_ADAPTER=${VITE_RAFFLE_EVENTS_ADAPTER} \n    VITE_EVENT_COMMENTS_ADAPTER=${VITE_EVENT_COMMENTS_ADAPTER} \
```

원인은 편집에 쓴 heredoc 이 백슬래시를 한 번 먹은 것이다. **그 도구로 백슬래시를 넣을 때는 `chr(92)` 처럼 우회해야 한다.**

**로컬 `pnpm build` 는 `Dockerfile` 을 쓰지 않는다.** 그래서 앞 표의 검증이 전부 통과했는데도
이미지 빌드는 깨져 있었다 — 번들 검증이 이 파일을 한 글자도 보지 않는다.

`git diff --cached` 를 읽다가 발견했다. **커밋 전 staged diff 를 눈으로 보는 절차가 잡아낸
것**이다.

### 3-2. 그래서 구조를 기계적으로 검사했다

```
ENV block lines: 13
OK: only last ENV line lacks trailing backslash
ARG=13 ENV-lhs=13
OK: ARG list == ENV list
build.args=13 dockerfile=13 env.example=13
build.args-only : []   dockerfile-only : []   example-only : []
```

**세 파일의 키 목록이 13개로 정확히 일치**하고, `ENV` 이음줄이 마지막 줄에서만 끊긴다.

🔴 **이미지를 실제로 빌드하지는 못했다** — 이 기기의 Docker 데몬이 떠 있지 않다
(`failed to connect to the docker API`). CI 의 FE 단계가 그 검증을 대신한다.

---

## §4. 아직 안 끝난 것 · 남은 위험

### 4-1. 🔴 CI 번들 가드가 여전히 약하다

`/api/v1` 표지가 죽은 번들에서도 살아남는다는 것이 이번에 드러났다. **다음에 어댑터 키를
하나 더 늘리면 같은 일이 또 조용히 지나간다.**

보강 후보 — **크기 하한이 아니라** 화면 문자열 표지를 여러 개 보는 쪽이 맞다(`-633` 이 크기를
쓰지 않기로 한 이유가 그대로 유효하다). 또는 **어댑터 키 목록을 세 파일에서 뽑아 대조**하는
검사가 더 근본적이다.

### 4-2. 이 번들이 이미 배포됐는지 확인하지 않았다

`-724` 머지 이후 dev CD 가 돌았다면 **dev 에 빈 화면이 올라가 있다.** 다만 지금 웹훅에서
Push 트리거를 빼 둔 상태라 CD 가 안 붙었을 수 있다. **dev 를 열어 확인해야 한다.**

### 4-3. 댓글 기능 자체는 확인하지 않았다

이 티켓은 **번들이 살아 있게 만드는 것**까지다. 댓글 화면이 실서버와 제대로 붙는지는
`-724` 결과 문서가 남긴 항목이다 — *"`VITE_EVENT_COMMENTS_ADAPTER=http` 로 바꿔 실서버에
붙이는 확인이 남아 있다."*
