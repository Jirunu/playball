# [S15P21A503-840] 코드가 반증하는 문서 서술 정정 — 계획

| | |
|---|---|
| 티켓 | [S15P21A503-840](https://ssafy.atlassian.net/browse/S15P21A503-840) `[BE] 코드가 반증하는 문서 서술 정정 묶음 — 테스트넷 ADR · 대사 도구 · PlayerCard env · prod 개인키 · 배치 상태` |
| 상위 에픽 | [S15P21A503-2](https://ssafy.atlassian.net/browse/S15P21A503-2) `[DEV] 개발 관련 기본 세팅 준비` |
| 브랜치 | `docs/S15P21A503-840-code-contradicted-docs` (base `develop` = `43e1fabf`) |
| 담당 | 조은진 (BE) · §9 는 인프라 담당(팀장) 영역이나 **이 티켓에서 고쳐도 좋다는 허락을 받았다** |
| 가르는 티켓 | [686](https://ssafy.atlassian.net/browse/S15P21A503-686) — 목록 누락·끊긴 링크·상태 표시는 그쪽 (머지 완료) |

**완료 기준**

1. 아래 9건의 서술이 코드·배포 산출물과 일치한다
2. **동작 변경이 없다** — 바뀌는 것은 `.md` 뿐이다
3. §1 은 **새 ADR-0019 를 쓰고 0003 을 `대체됨` 으로** 한다 (확정, §7)

---

## 1. 왜 이 작업이 필요한가

2026-09-21 문서 전수 점검에서 나온 26건 중, **그대로 따라 하면 실패하거나 반대로 이해하게 되는** 서술만 모은 것이 이 티켓이다. 686 이 맡은 쪽(링크 깨짐·목록 누락)과 성질이 다르다 — 이쪽은 밟으면 그 자리에서 사고가 난다.

특히 두 건은 **문서를 믿고 따라 한 사람이 손해를 보는** 구조다.

| | 문서를 따르면 |
|---|---|
| §5 | `CHAIN_PLAYER_CARD_ADDRESS` 가 env 목록에 없어서 안 채운다 → `CHAIN_ADAPTER=rpc` 면 **부팅이 거부된다** |
| §9 | prod 에 dev 개인키를 복사한다 → prod 컨트랙트가 `NotAdmin`·`NotRelayer` 로 되돌린다 → **이벤트 생성도 정산도 안 된다** |

### 각 항목이 몇 줄짜리인데 왜 한 티켓·한 MR 인가

686 과 같은 판단이다. 9건을 쪼개면 티켓·MR 관리 비용이 일보다 커진다. 전부 `.md` 한 종류이고 서로 충돌하지 않는다.

---

## 2. 현재 상태 — 9건을 코드로 대조한 결과

착수 전에 9건을 전부 코드·배포 산출물로 확인했다. **티켓 표의 주장은 9건 모두 사실이다.**

| § | 문서가 말하는 것 | 실제 (확인한 근거) |
|---|---|---|
| 1 | 퍼블릭 테스트넷은 **Sepolia**(11155111) — `adr/0003` 전체, `adr/README.md:17` | **Polygon Amoy**(80002). `contracts/deployments/80002.{dev,prod}.json` 존재 |
| 2 | 잔액 대사 도구는 **없다** — `adr/0011:33,136`, `be/src/indexer/replay/README.md:23` | `package.json:19` `"reconcile"`, `be/package.json:21` |
| 3 | *"구현 전. NFT 기능의 코드는 아직 없다"* — `docs/pinata_integration.md:3` | `be/src/clients/pinata/` + `nft-mints.controller.ts` 라우트 **5개** |
| 4 | BE 는 `CHAIN_PLAYER_CARD_ADDRESS` 를 **안 읽는다** — `contracts/README.md:210-211`, `adr/0018:168` | `env.schema.ts:145` 정의 · **`:728-729` 이 `rpc` 면 필수로 강제** |
| 5 | (env 목록에 **아예 없다**) — `docs/SETUP.md` §9-2, `infra/PROD-SETUP.md` | 두 파일 모두 `CHAIN_PLAYER_CARD_ADDRESS` **0건**. §4 와 반대 방향의 같은 사고 |
| 6 | 배치 상태 **5종** (`MINED`·`CONFIRMED` 포함) — `docs/api_convention.md:400` | **3종**. `packages/shared/src/statuses.ts:130`, 스펙이 `statuses.spec.ts:122` 에서 단언 |
| 7 | `CONFIRMED` · `relayer_batches` · `MATCHED` · `RELAYER_POLL_MS` 기본 **1초** — `be/src/relayer/README.md:13,51,59,78,79` | 없음 · `tx_batches`(`schema.prisma:812`) · 없음 · **3000ms**(`env.schema.ts:244`) |
| 8 | `PlayerCard` 는 31337 에만 — `contracts/README.md:441` | `80002.dev.json`·`80002.prod.json` **둘 다 있다** |
| 9 | *"prod 는 dev 와 **같은 Amoy 배포를 공유한다**"* → dev 키를 복사하라 — `infra/PROD-SETUP.md:245-246,251-258,166-167,481-495` | **다른 배포다.** 아래 §2-1 |

### 2-1. §9 — 체인에서 직접 확인했다

`contracts/scripts/lib/deploy-env.ts:38-39` 가 dev 는 `AMOY_DEV_*`, prod 는 `AMOY_PROD_*` 키로 배포한다. Amoy 체인에서 두 `PredictionMarket` 의 `admin()`·`relayer()` 를 읽은 결과:

| | market | `admin()` | `relayer()` |
|---|---|---|---|
| dev | `0x320a…65f4` | `0xca27…1606` | `0x3f75…d915` |
| prod | `0x5738…bE24` | `0x4e39…47f5` | `0xf9f6…9c75` |

**네 주소가 전부 다르다.** `admin` 은 생성자 고정이고 setter 가 없다 — 이건 `PROD-SETUP.md` 자신이 맞게 적어 둔 사실이다. 그러니 *"같은 배포를 공유한다"* 라는 **전제 한 문장만 틀렸고, 거기서 나온 결론이 전부 뒤집힌다.**

같은 저장소가 이미 맞는 사실을 적어 둔 곳도 있다 — `contracts/README.md:345` *"키가 넷인 것은 dev·prod 가 같은 Amoy 체인에 서로 다른 컨트랙트를 올리기 때문"*. `PROD-SETUP.md:221` 도 *"dev 는 80002.dev.json 을 본다"* 로 분리를 전제한다. **문서 안에서 모순이다.**

> **prod 운영 설정은 확인하지 않았다.** SSH 가 없어 `/etc/pred-block/prod.env` 의 실제 값을 못 본다. 담당자 판단으로 **문서가 낡은 것이고 prod 는 문서대로 세팅되지 않았다**고 보고 진행한다. 남은 위험은 §6.

---

## 3. 무엇을 할 것인가 — 파일 단위

### §1. ADR-0003 (테스트넷) → **새 ADR-0019 를 쓰고 0003 을 `대체됨` 으로**

§7 에서 확정했다. `adr/README.md:41` 이 정한 방식이고, `template.md` 가 이미 `대체됨 (ADR-NNNN 으로)` 상태를 지원한다.

| 파일 | 할 일 |
|---|---|
| `docs/adr/0019-public-testnet-amoy.md` | **신규.** 결정 = Polygon Amoy(80002) |
| `docs/adr/0003-public-testnet.md` | 헤더 `- **상태** 승인` → `대체됨 (ADR-0019 로)`. **본문은 그대로 둔다** — Sepolia 검토 기록이 남을 가치가 있다 |
| `docs/adr/README.md` | `:17` 0003 행 상태를 `대체됨` 으로, 0019 행 추가 |
| `contracts/README.md` | `:322` 의 *"Amoy 로 확정"* 근거 링크를 0003 → **0019** 로 |

**0019 의 근거 절에 쓸 것 — 검증 가능한 것만.**

- **블록 생성 속도.** Sepolia 보다 빠르다 — 블록체인 담당자 확인(2026-09-21). 0003 자신이 `:83` 에서 *"블록 2초로 빠르고"* 를 **Base Sepolia 의 장점으로 이미 인정**했고, 거기서 Base Sepolia 를 뺀 이유는 속도가 아니라 **L1 은퇴 리스크 상속**이었다(`:83-84`). Amoy 는 그 리스크 없이 같은 장점을 준다 — 0003 의 분석과 모순되지 않는다
- **Sepolia EOL 2026-09-30.** 0003 `:91` 이 이미 알고 내린 결정이라고 적어 두었다
- **경위.** [-366](https://ssafy.atlassian.net/browse/S15P21A503-366) 이 배포를 수행했다

> ⚠️ **전환 사유가 당시 기록되지 않았다는 사실을 0019 에 그대로 적는다.** 위 근거는 **2026-09-21 에 사후 확인한 것**이지 -366 시점의 기록이 아니다. 지어내지 않는다.

### §2. 대사 도구가 생겼다

| 파일 | 줄 | 고칠 것 |
|---|---|---|
| `docs/adr/0011-replay-scope-excludes-balance.md` | 33, 136 | *"그 도구는 존재하지 않는다 / 후속 과제"* → `pnpm reconcile` 로 해결됨([-586](https://ssafy.atlassian.net/browse/S15P21A503-586)) |
| `be/src/indexer/replay/README.md` | 23 | *"그 도구는 아직 없다"* → 같은 정정 |

0011 은 ADR 이라 **본문을 덮어쓰지 않고 §결과 아래에 후속 반영을 덧붙인다** (결정은 유효하고, 후속 과제만 닫혔다).

### §3. Pinata 문서 상태

`docs/pinata_integration.md:3-4` 의 `> **상태: 구현 전.** NFT 기능의 코드는 아직 없다.` → 구현 완료로. `be/src/clients/pinata/` 와 NFT 라우트 **5개**를 가리킨다.

### §4. PlayerCard env 를 "안 읽는다" → "rpc 면 필수"

| 파일 | 줄 |
|---|---|
| `contracts/README.md` | 210-211 (⚠️ 블록 전체) |
| `docs/adr/0018-redeploy-full-reset.md` | 168-170 (🟡 항목) |

0018 도 ADR 이라 §2 와 같은 방식 — 본문 대신 후속 반영을 덧붙인다.

### §5. env 목록에 `CHAIN_PLAYER_CARD_ADDRESS` 추가

| 파일 | 위치 |
|---|---|
| `docs/SETUP.md` | §9-2 env 블록 (`:243-244` 아래) |
| `infra/PROD-SETUP.md` | §1-3 env 표 · `:441` 키 목록 |

`be/.env.example` 에는 이미 있다(4건) — **손대지 않는다.**

### §6. 배치 상태 5종 → 3종

`docs/api_convention.md:400` 의 `TX_BATCH_STATUSES` 행을 `BUILDING` `SUBMITTED` `FAILED` 로. `MINED`·`CONFIRMED` 는 [-423](https://ssafy.atlassian.net/browse/S15P21A503-423) 이 지웠고, **도달 불가 상태를 기다린 것이 [-368](https://ssafy.atlassian.net/browse/S15P21A503-368) 장애의 원인**이었다 — 그 경위를 한 줄 남긴다.

### §7. 릴레이어 README 4건

`be/src/relayer/README.md` — 13(`1초`→`3000ms`) · 51·59(`CONFIRMED` 상태 제거) · 78(`relayer_batches`→`tx_batches`) · 79(`MATCHED` 제거).

### §8. PlayerCard 배포 범위

`contracts/README.md:441` 주석 `// -703 부터. 31337 에만 있고 Amoy 에는 아직 없다` → 80002 dev·prod 둘 다 있다([-704](https://ssafy.atlassian.net/browse/S15P21A503-704), 2026-09-18).

### §9. prod 개인키 — **이 티켓에서 제일 중요한 것**

`infra/PROD-SETUP.md` 에서 고칠 곳:

| 줄 | 지금 | 고칠 것 |
|---|---|---|
| 245-246 | 표: 두 키가 dev 와 🔴 **같다** (예외) | 🔴 **다르다** — 예외가 아니다 |
| 251-258 | 소제목 *"개인키 두 개가 dev 와 같아야 하는 이유"* + *"prod 는 dev 와 같은 Amoy 배포를 공유한다"* | 제목·전제를 뒤집고, **같은 체인 / 다른 컨트랙트**임을 §2-1 의 주소로 보인다 |
| 166-167 | env 표: *"`dev.env` 에서 복사"* | `contracts/.env.example` 의 `AMOY_PROD_*` 에 대응하는 값 |
| 481-495 | 드리프트 검사: 두 키가 `SAME` 이어야 한다 | `DIFF` 여야 한다 |
| 262-274 | dev→prod 복사 **스크립트** | **삭제한다.** 남겨두면 다음 사람이 그대로 실행한다 |

---

## 4. 검증

문서만 바뀌므로 테스트가 아니라 **대조**가 검증이다.

| 단계 | 확인 방법 |
|---|---|
| 1. 고친 줄이 코드와 맞는가 | §2 표의 근거를 다시 grep 해 문서 문구와 한 줄씩 대조 |
| 2. 동작 변경이 없는가 | `git diff --stat` 이 `.md` 만 보인다 |
| 3. §9 의 주소가 맞는가 | `contracts/deployments/80002.{dev,prod}.json` 과 문서 표가 일치 |
| 4. 링크가 살아 있는가 | 새로 쓴 상대경로 링크를 파일 존재로 확인 |
| 5. lint · typecheck | **실행 대상 아님** — `.md` 만 바뀐다. 결과 문서에 그 사유를 적는다 |

---

## 5. 하지 않을 것

- **코드·설정을 고치지 않는다.** `.md` 만 바뀐다. `env.schema.ts`·`statuses.ts` 는 문서가 맞춰야 할 정본이지 수정 대상이 아니다.
- **`be/.env.example` 을 손대지 않는다** — 이미 맞다.
- **prod 운영 설정을 바꾸지 않는다.** 이 티켓은 문서만이다. prod.env 가 실제로 틀렸다면 그건 별도 티켓이다.
- **686 의 영역(링크 깨짐·목록 누락)을 다시 훑지 않는다.** 이미 머지됐다.
- ADR **0002·0015** 는 건드리지 않는다 — 이번 9건에 없다.
- ~~`PROD-SETUP.md:244` 의 `CHAIN_ADAPTER` dev=`mock` → 범위 밖~~
  → 🔄 **구현 중 범위 안으로 옮겼다.** 아래 §8 참조
- 🔴 **`GPU_ADAPTER` · `GPU_BASE_URL` · `PINATA_ADAPTER` · `PINATA_JWT` 가 `PROD-SETUP.md` 에
  없는 것 → 범위 밖.** §5 와 같은 종류이고 더 위험하지만(기본값 `mock` 이라 **조용히** 실패한다),
  **인프라 담당이 같은 시점에 인지해 직접 고칠 수 있어 충돌을 피한다.**
  근거와 넘길 내용은 결과 문서 §4 에 적었다

---

## 6. 남은 위험

| | |
|---|---|
| 🔴 **prod.env 실물을 못 봤다** | SSH 가 없다. *"문서만 낡았다"* 는 담당자 판단에 기댄 전제다. 실제로 prod 에 dev 키가 들어 있다면 문서를 고쳐도 **prod 는 여전히 고장난 상태**다 — 그건 이 티켓 밖이고, 발표 전에 따로 확인해야 한다 |
| ✅ **`PROD-SETUP.md` 의 dev=`mock` — §8 로 해소** | 아래 §8 참조. 구현 중에 판단을 바꿨다 |

---

## 7. 결정 기록 — §1 을 새 ADR 로 가른 이유

`adr/README.md:41` 이 *"결정이 뒤집히면 새 번호로 쓰고, 옛 문서를 `대체됨` 으로"* 라고 정해 두었다. 이 저장소에서 `대체됨` 이 되는 **첫 ADR** 이다 (0000~0018 전부 `승인`).

0003 본문을 갱신하는 쪽(더 싸다)을 택하지 않은 이유는 두 가지다.

- **컨벤션에 어긋난다.** 첫 사례를 예외로 만들면 규칙이 남지 않는다
- **0003 은 제목부터 Sepolia 고 본문 14곳이 Sepolia 다.** 덮어쓰면 *"Sepolia 를 검토해서 골랐다가 버렸다"* 는 경위가 통째로 사라진다. 그 기록이 0019 의 근거를 떠받친다 (§3-§1)

전환 근거는 블록체인 담당자 확인으로 확보했다 — **Sepolia 보다 블록 생성이 빠르다.**

---

## 8. 구현 중 바뀐 것 — `CHAIN_ADAPTER` 를 범위 안으로

**계획 당시 판단:** dev 의 `CHAIN_ADAPTER` 가 발표 준비 중 계속 바뀌는 값이라 문서화 대상이 아니다 → 범위 밖.

**바꾼 이유:** §9 를 고치다 보니 `PROD-SETUP.md` 의 두 서술이 **§9 와 같은 전제에 매달려 있었다.**

| 위치 | 서술 | 무엇에 기대고 있었나 |
|---|---|---|
| §1-4 표 | `CHAIN_ADAPTER` 는 dev 와 **다르다** (prod `rpc` · dev `mock`) | *"두 환경이 같은 키를 쓴다"* |
| *"🔴 그래서 dev 백엔드를 `mock` 으로 내려야 한다"* | 같은 키를 두 프로세스가 쓰면 논스가 충돌한다 | 같은 전제 |

**[`CI-CD.md`](../../../infra/CI-CD.md) §11 은 이미 갱신돼 있었다.**

- `§11-1` — *"✅ 2026-09-18 해소. 분리 배포로 전제가 사라졌다. **지금은 둘 다 `rpc` 인 것이 정상 구성이다**"*
- `§11-2` — 표가 dev·prod 둘 다 `rpc` 로 적혀 있고, *"관리자·릴레이어 계정도 갈라져 있어 논스를 다투지 않는다"*

즉 **`PROD-SETUP.md` 혼자 낡아 있었다.** §9 의 전제만 고치고 이 둘을 남기면 **같은 문서 안에서 모순이 그대로 남는다** — 이 티켓이 없애려는 바로 그 상태다. 그래서 범위 안으로 옮겼다.

**한 일은 문서 정합뿐이다.** 운영 규칙을 새로 정하지 않았고, `CI-CD.md` 도 건드리지 않았다. `PROD-SETUP.md` 가 이미 정본인 `CI-CD.md` §11 을 가리키도록 맞췄을 뿐이다.

> 이 판단은 *"dev 의 `CHAIN_ADAPTER` 가 지금 유동적"* 이라는 사실과 충돌하지 않는다.
> 문서가 적어야 하는 것은 **정상 구성**(`CI-CD.md` §11-2 = `rpc`)이고,
> 오늘 누가 잠시 `mock` 으로 내려 둔 것은 문서가 따라갈 값이 아니다.
