# [S15P21A503-405] SETUP 문서의 CI 테스트 실행 서술 정정 — 결과

| 항목 | 내용 |
|---|---|
| **티켓** | [S15P21A503-405](https://ssafy.atlassian.net/browse/S15P21A503-405) — `[BE] SETUP 문서의 CI 테스트 실행 서술 정정` |
| **브랜치** | `docs/S15P21A503-405-setup-ci-scope` |
| **담당** | 이예준 (BE) · SP 1 |
| **결과** | `docs/SETUP.md` §8 의 *"CI 는 테스트를 돌리지 않는다"* 가 사실과 달라 정정했다. **CI 가 덮는 범위와 덮지 않는 범위를 표로 갈랐다.** |

> ⚠️ **계획서를 따로 쓰지 않았다.** 티켓 설명이 곧 계획인 2줄짜리 사실 정정이라 판단했다(CLAUDE.md §2 *"사소한 일에는 판단해서 적용한다"*). 절차에서 벗어난 것이므로 여기 적어 둔다.

---

## §1 무엇이 틀렸나

`docs/SETUP.md` §8 이 이렇게 적고 있었다.

> Jenkins `be-ci` 가 돌리는 것은 lint · typecheck · depcruise · build 까지이고 **테스트는 없습니다**

실제 [`infra/jenkins/run-ci.sh`](../../../infra/jenkins/run-ci.sh) 의 `be` 잡은 테스트를 돌린다.

```bash
pnpm --filter @app/shared test
pnpm --filter be test
```

`contracts` 도 자기 잡에서 `pnpm --filter contracts test` 를 돌린다.

### 왜 낡았나 — 같은 날 몇 시간 차이다

| 커밋 | 날짜 | 무엇 |
|---|---|---|
| `3d98e0a` (S15P21A503-267) | 2026-09-03 | 이 문장을 **썼다.** 그 시점에는 사실이었다 |
| `b380fa5` (S15P21A503-266) | 2026-09-03 | `run-ci.sh` 에 **테스트 두 줄을 넣었다** |

`git merge-base --is-ancestor` 로 순서를 확인했다 — 문서가 먼저다. 문서를 쓴 사람의 잘못이 아니라, **뒤에 CI 를 바꾸면서 그 문서를 함께 보지 않은 것**이 원인이다.

## §2 어떻게 고쳤나

*"테스트가 없다"* 를 *"범위가 다르다"* 로 바꾸고 표로 갈랐다.

| | CI 가 돌리는가 |
|---|---|
| `@app/shared` 단위 · `be` 단위 (`be-ci` 잡) | ✅ |
| `contracts` (`contracts-ci` 잡) | ✅ |
| **`be` 통합 · e2e (`test:e2e`)** | ❌ |

**원래 문서의 결론은 살렸다.** *"로컬에서 `pnpm test` 를 돌리는 것이 유일한 방어"* 라는 경고는 **통합·e2e 범위에서는 지금도 맞다** — 실 DB 가 필요해 CI 에 넣을 수 없기 때문이다. 그 조건을 붙여 *"DB 를 쓰는 경로는"* 으로 좁혔다.

컨트랙트를 만지면 백엔드 테스트를 함께 돌리라는 안내도 그대로 뒀다. ABI·`topic0` 이 바뀌면 인덱서가 조용히 고장 나는 것은 CI 가 단위 테스트를 돌리는 것과 무관하다.

## §3 검증 결과

| 확인 | 결과 |
|---|---|
| `run-ci.sh` 와 표가 일치하는가 | 네 잡(`fe`·`be`·`ai`·`contracts`)을 직접 읽어 대조했다 |
| 같은 서술이 다른 문서에도 있는가 | `docs/ARCHITECTURE.md:385` 는 *"`pnpm test` 와 CI 가 그대로 함께 돌립니다"* 로 **이미 맞다.** `README.md` · `be/README.md` 에는 해당 서술이 없다 |
| 중복 문장 | 편집 중 ABI 안내가 두 번 들어가 지웠다 |

**`pnpm lint` · `pnpm typecheck` · `pnpm test` 는 실행 대상이 아니다.** 이 티켓의 변경은 `docs/` 하위 마크다운 하나뿐이고 TypeScript 파일이 없다.

## §4 남은 것

없다. 다만 원인이 *"CI 를 바꾸면서 문서를 함께 보지 않은 것"* 이라 같은 일이 다시 날 수 있다. `infra/jenkins/run-ci.sh` 를 고치는 사람이 `docs/SETUP.md` §8 을 함께 보게 만드는 장치는 이 티켓 범위 밖이다 — 필요하다고 판단되면 별도 티켓으로 다룬다.
