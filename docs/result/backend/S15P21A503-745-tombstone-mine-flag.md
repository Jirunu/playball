# [BE] 삭제된 댓글 응답에도 `mine` 을 실어 내 묘비를 구분하게 하기 — 결과

| | |
|---|---|
| **티켓** | [S15P21A503-745](https://ssafy.atlassian.net/browse/S15P21A503-745) |
| **브랜치** | `feature/S15P21A503-745-tombstone-mine-flag` (base: `develop` @ `5446fd90`) |
| **계획서** | [docs/plan/backend/S15P21A503-745-tombstone-mine-flag.md](../../plan/backend/S15P21A503-745-tombstone-mine-flag.md) |
| **결과** | 묘비의 `mine` 고정(`false`)을 풀었다. **코드 변경은 사실상 한 줄**이고 프론트는 손대지 않았다 |

---

## §0 이 문서를 읽기 전에

| 말 | 뜻 |
|---|---|
| **묘비 (tombstone)** | 지워진 댓글을 목록에서 빼지 않고 **내용만 비워** 자리를 지키는 줄. [743](https://ssafy.atlassian.net/browse/S15P21A503-743) 에서 도입했다 |
| **`mine`** | 응답 항목의 불린. *"이 댓글을 지금 조회하는 사람이 썼는가"*. 화면이 **말풍선의 좌우·색**과 **삭제 버튼 노출**에 쓴다 |

## §1 무엇이 문제였나

743 은 묘비에서 작성자(`author`)를 통째로 뺐다. 그때 `mine` 도 같은 결로 묶어 `false` 에 고정했고, 근거를 이렇게 적었다.

> 보내면 **지운 사람만 자기 묘비를 다르게 보게 되어** 오히려 눈에 띈다.

**틀린 판단이었다.** 화면은 내 말풍선을 오른쪽·네이비로, 남의 것을 왼쪽·흰색으로 그린다. 묘비에 `mine` 이 없으면 **내가 지운 댓글이 새로고침 후 화면 반대편으로 건너간다.** 자리를 지키려고 묘비를 만들었는데 정작 자리를 옮기는 셈이다.

724 는 이것을 화면에서 절반만 막았다 — `markDeleted` 가 지우기 직전의 줄에서 `mine` 을 물려받으므로 **그 세션 안에서는** 자리가 유지된다. 새로고침하면 서버 값으로 덮여 무너진다.

### 착수 전 실측

```
# user02 로 작성 → 삭제 → 같은 토큰으로 재조회 (= 새로고침)
id=5  deleted=true   mine=false   ← 방금 내가 지운 내 댓글
id=4  deleted=false  mine=true    ← 살아 있는 내 댓글은 정상
```

> 🔴 **살아 있는 댓글의 구분은 원래부터 새로고침에 강했다.** 서버가 `userId` 로 매번 다시 판정하므로 시크릿 창이든 재접속이든 정확하다. 이 티켓이 고친 것은 **묘비뿐**이고, 그래서 겉보기에 *"잘 되는데?"* 로 보이기 쉬운 결함이었다.

## §2 구조 — 무엇이 어디서 바뀌었나

```
be/src/modules/comments/
├── comments.service.ts                   ← ① toItem 의 mine 고정 해제 (실질 변경 전부)
├── comments.service.spec.ts              ← ② 단위 테스트 4건 추가·1건 뒤집기
└── dto/comments-page.response.dto.ts     ← ③ 문서 주석

be/test/event-comments.e2e-spec.ts        ← ④ 단언 1건 뒤집기 + 케이스 1건 추가
docs/api_convention.md                    ← ⑤ 묘비 규칙에 mine 추가
docs/result/backend/…-743-….md            ← ⑥ 뒤집힌 문장에 표시
docs/result/frontend/…-724-….md           ← ⑦ 해결된 "남은 위험" 에 표시
```

**프론트는 한 글자도 안 바뀌었다.** 계획서 §4-3·§4-4 의 가정을 착수 전에 확인했고 둘 다 맞았다 — FE `DeletedComment` 타입에 `mine: boolean` 이 이미 있었고(서버가 `false` 를 보내고 있었으므로), 묘비 분기는 삭제 버튼을 **아예 그리지 않는다**(`onDelete` 를 넘기는 자리도 없다).

## §3 코드

### ① `comments.service.ts`

판정식을 **분기 앞으로 끌어올려** 두 갈래가 같은 값을 쓰게 했다.

```ts
// 🔴 `mine` 판정은 살아 있는 줄과 **같은 식**이어야 한다. 갈리면 조용히 어긋난다.
const mine = viewerId !== null && row.userId === viewerId;

if (row.deletedAt !== null) {
  return { id: …, deleted: true, body: '', createdAt: …, mine };
}
return { id: …, deleted: false, author: {…}, body: row.body, createdAt: …, mine };
```

`false` 를 `mine` 으로 바꾸기만 해도 됐지만, **식을 복사해 두 곳에 남기면 나중에 한쪽만 고쳐질 수 있다.** 한 번 계산해 둘이 나눠 쓴다.

새로 조회하는 것은 없다. `viewerId` 는 이미 이 함수의 인자였고 `rowSelect` 에 `userId` 도 이미 있었다 — 743 이 값을 들고 있으면서 안 쓴 것뿐이다.

### ③ `author` 는 빼는데 `mine` 은 싣는 것이 왜 모순이 아닌가

743 의 결정과 충돌해 보이므로 DTO 주석·서비스 주석·테스트 주석 세 곳에 같은 근거를 남겼다. **노출 범위가 다르다.**

| | 누가 보는가 | 무엇을 알게 되는가 |
|---|---|---|
| `author` (닉네임) | **모든 조회자** | *"심플이 무언가를 썼다가 지웠다"* — 지운 사실이 **제3자에게** 영구히 남는다 |
| `mine` | **본인만** `true` | *"이건 내가 쓴 거였다"* — **이미 아는 사실**이다 |

남이 보는 화면에서는 `mine` 이 어차피 `false` 다. 즉 이 변경으로 **밖으로 나가는 정보가 하나도 늘지 않는다.** 743 이 막으려던 것은 "제3자에게 남는 기록" 이고 `mine` 은 그 범주가 아니다 — 둘을 같은 결로 묶은 것이 잘못이었다.

### ②④ 테스트

743 이 넣은 `내가 쓴 것이어도 mine 은 false 다` 를 **`내가 쓴 것이면 mine 이 true 다`** 로 뒤집고, 세 갈래를 각각 못 박았다.

| 케이스 | `mine` |
|---|---|
| 내 묘비 | `true` |
| 남의 묘비 | `false` |
| 비로그인 조회 | `false` |
| **`mine: true` 여도 본문·작성자는 안 나간다** | — 743 의 보장이 안 깨졌는지 |

e2e 에는 `남이 지운 묘비는 mine 이 false 다` 를 더했다 — **작성자가 아닌 사람의 토큰**으로 조회한다. 목이 아니라 실제 가드·JWT 를 거치므로 `viewerId` 가 제대로 채워지는지까지 본다.

## §4 검증 결과

| 명령 | 결과 |
|---|---|
| `pnpm --filter be exec jest src/modules/comments` | ✅ **164 tests** (743 대비 +3) |
| `pnpm --filter be test:e2e -- event-comments` | ✅ **32 tests** (743 대비 +1, 실 DB `db-test:5443`) |
| `pnpm --filter be test` | ✅ 전체 회귀 |
| `pnpm lint` · `pnpm typecheck` | ✅ 각각 한 번 |

### 🔴 실물 재현 — 착수 전과 같은 절차

로컬 dev 서버(`app` DB)에 남아 있던 묘비(id=5, `user02` 가 지운 것)를 두 사람으로 조회했다.

```
# 작성자 본인 (user02)
id=5  deleted=true   mine=true    author=false   ← 착수 전에는 mine=false 였다
id=4  deleted=false  mine=true    author=true

# 남 (user03)
id=5  deleted=true   mine=false
id=4  deleted=false  mine=false
```

세 가지가 한 번에 확인된다 — 본인에게 `true`, 남에게 `false`, 그리고 **`author` 는 여전히 안 나간다.**

## §5 아직 안 끝난 것 / 남은 위험

### 화면에서 눈으로 확인하지 않았다

API 응답까지만 봤다. 브라우저에서 *"내 댓글 삭제 → F5 → 오른쪽 네이비 묘비로 남는가"* 는 확인하지 못했다. 프론트 코드를 안 바꿨고 `DeletedComment.mine` 이 이미 그 값을 쓰도록 되어 있으므로 논리적으로는 맞지만, **눈으로 본 것은 아니다.**

### dev DB 에 테스트용 묘비가 남아 있다

743 검증 때 만든 댓글(id=5)이 소프트 삭제 상태로 남아 있다. 이번에도 재현에 썼다. 시연 데이터가 아니므로 정리해도 되고, 묘비 화면 확인용으로 둬도 된다.

### 이 변경은 댓글에만 영향을 준다

`toItem` 은 댓글 모듈 안에만 있다. 전역 동작을 바꾸지 않는다.

> 참고: 같은 세션에서 만든 [749](https://ssafy.atlassian.net/browse/S15P21A503-749)(429 응답에 남은 시간 싣기)는 **전역 가드**를 건드리므로 성격이 다르다.
