# S15P21A503-786 결과 · 가입·로그인·내 정보 문구를 요체로

| | |
|---|---|
| 티켓 | [S15P21A503-786](https://ssafy.atlassian.net/browse/S15P21A503-786) |
| 브랜치 | `feature/S15P21A503-786-auth-polite-copy` (`origin/develop` `051382c7` 기준) |
| 계획서 | [`S15P21A503-786-auth-polite-copy.md`](../../plan/frontend/S15P21A503-786-auth-polite-copy.md) |
| 결과 | **14곳을 요체로 바꿨다.** 파일 4개. 티켓 추정(35곳)보다 훨씬 작았고, 이유는 §1-2 에 있다 |

---

## 0. 이 티켓이 닫은 것

`/account`(내 정보)에 **`입니다`체가 두 줄만 남아 있었다.** `-783` 이 지갑 카드를 요체로
바꿀 때 `MyProfilePage` 가 카드에 **넘기는 `note` 값**은 일부러 남겼기 때문이다 — 호출하는
화면이 그 값을 소유한다는 규칙(`-782` 선례) 때문이다.

```
변경 전                                                        변경 후
등록된 지갑은 그대로 유지돼요.                    (-783)   →   그대로
가입시 등록한 지갑은 바꿀 수 없어요.              (-783)   →   그대로
충전한 코인은 …이 지갑으로 들어옵니다.            (남김)   →   …들어와요.
충전·인출 기록을 조건으로 찾아볼 수 있습니다.     (남김)   →   …있어요.
```

➡️ **이제 `/account` 화면에 남은 `입니다`체는 목업이 주는 실패 사유 한 줄뿐이다** (§3-2).

## 1. 구조

### 1-1. 바꾼 파일 4개 · 14곳

| 파일 | 곳 | 무엇 |
|---|---|---|
| `auth/components/MyProfilePage.tsx` | 6 | 저장 실패 · 잔액/내 정보 조회 실패 · 지갑 카드 `note` · 내역 안내 · 묶인 포인트 설명 |
| `auth/components/SignupInformationStep.tsx` | 3 | 아이디·닉네임 중복 확인 (확인 중 · 실패 2종) |
| `auth/components/SignupWalletStep.tsx` | 2 | 지갑 상태 확인 실패 · 요청 처리 실패 |
| `auth/hooks/useWalletBinding.ts` | 3 | 지갑 상태 확인 · 연결 · 계정 전환 실패 |

### 1-2. 🔴 왜 티켓 추정(35곳)보다 작았나

| 이유 | 곳 |
|---|---|
| **가입 흐름이 처음부터 요체로 쓰여 있었다.** `SignupSubmitStep` · `SignupSignatureStep` · `SignupConsentStep` · `SignupFlow` · `LoginPage` · `AuthGate` · `AuthProvider` 의 `니다` 는 **전부 주석**이다 | − |
| **지갑 카드 6곳을 `-783` 이 이미 끝냈다** (`ConnectedWalletCard` 2 · `WalletBindingStatus` 4) | −6 |
| 개발자용 `throw` 2곳 제외 (§1-3) | −2 |

`SignupInformationStep` 은 **절반만 요체였다.** 같은 함수 안에서 갈려 있었다 —
`중복 확인이 필요해요.` · `사용할 수 있어요.` · `이미 사용 중이에요.` 는 요체였는데
`확인하고 있습니다.` · `실패했습니다.` 만 `입니다`체였다. 이 티켓이 그 셋을 맞췄다.

### 1-3. 제외 — 개발자용 `throw` 2곳

```
hooks/useCurrentUserId.ts:25   'useCurrentUserId 는 로그인 상태에서만 쓸 수 있습니다. '
model/authContext.ts:29        throw new Error('useAuth 는 AuthProvider 안에서만 쓸 수 있습니다.')
```

훅을 잘못 쓴 **개발자에게 던지는 오류**다. 사용자 화면에 뜨지 않는다.
`-783` 에서 `wallet/model/networks.ts` 의 `VITE_CHAIN_ID` 설정 오류를 같은 이유로
제외했으므로(사용자 결정) 같은 기준을 적용했다. **의도된 잔존이다.**

### 1-4. 제외 — 약관·개인정보 동의 본문 55곳

`legal/TermsOfServiceText.tsx`(37) · `legal/PrivacyConsentText.tsx`(18). 법적 문서다.
동의 **화면**(`SignupConsentStep`)의 안내 문구는 대상이었지만 **이미 요체**라 바꿀 것이 없었다.

### 1-5. ✅ 티켓 경고를 확인해서 해소했다

티켓 본문: *"`MyProfilePage` 는 이현우가 `-730` 에서 인라인 편집을 넣은 화면이다.
진행 중인 작업이 없는지 먼저 확인한다."*

- `-730`(인라인 편집) · `-744`(입력 길이 제한) **둘 다 `origin/develop` 에 머지됨**
- `origin/develop` 에 머지되지 않은 원격 브랜치 중 `auth/components` 를 건드리는 것 **0개**

## 2. 코드

### 2-1. 치환

`-783` 스크립트를 그대로 썼다. `[패턴, 치환, 기대 건수]` → 길이 내림차순 강제 정렬 →
건수 불일치는 건너뛰고 실패 보고.

```
치환 14건 · 실패 0건
```

⚠️ `지갑 상태를 확인하지 못했습니다.` 가 **두 파일에 각각** 있었다
(`SignupWalletStep:71` · `useWalletBinding:62`). 파일별로 기대 건수 1을 선언해 각각 검사했다.

### 2-2. 포맷 — 1파일 정리, 1파일 **건드리지 않음**

| 파일 | 변경 전 | 지금 | 조치 |
|---|---|---|---|
| `MyProfilePage.tsx` | 통과 | 어긋남 | **내 변경이 만든 것** → `--write` |
| `SignupInformationStep.tsx` | **어긋남** | 어긋남 | **건드리지 않음** |
| `SignupWalletStep.tsx` · `useWalletBinding.ts` | 통과 | 통과 | 없음 |

🔴 `SignupInformationStep.tsx` 은 **변경 전에도 어긋나 있었다.** prettier 가 고치려는 곳을
직접 확인했더니 **275~289줄의 `<input>` 들여쓰기**였고, 내가 바꾼 54~68줄과 **무관하다.**
`CLAUDE.md` §2-3 대로 남겼다 — `-782`(`detailError.ts`) · `-783`(`typedDataSigning.ts`) 와
같은 사례다 (§4-2).

diff 는 14줄 + prettier 가 접은 `<p>` 여닫는 줄 2개뿐이다.

## 3. 검증 결과

### 3-1. 화면에서 실제로 읽은 것

| 화면 | 읽힌 문장 |
|---|---|
| `/account` | 충전한 코인은 이 지갑에서 나가고, 인출한 코인은 이 지갑으로 **들어와요.** |
| `/account` | 충전·인출 기록을 조건으로 찾아볼 수 **있어요.** |
| `/login` | **`입니다`체 0곳** (원래부터 요체였다 — 바뀐 것이 없어야 정상이고 그랬다) |
| `/signup` 1단계 | 약관 동의 화면 — 이미 요체 |
| `/signup` 2단계 | `MetaMask 설치가 필요해요` — 이미 요체. **`입니다`체 0곳** |

### 3-2. `/account` 에 남은 한 줄 — 목업이 준 것

```
충전   2026. 9. 18. 오후 4:08   포인트   20,000 P   실패 · 모킹 결제가 거절되었습니다.
```

`mockChargeAdapter` 가 주는 실패 사유다. **공통 기준의 "목업·API 제외"** 에 해당한다.
`-783` 결과 문서 §5-2 에 같은 항목이 적혀 있다.

### 3-3. 측정으로 확인

`auth` 의 `components`·`hooks`·`model`·`lib` 을 다시 재서 **남은 것이 개발자용 `throw`
2곳뿐**임을 확인했다 (약관 55곳은 애초에 대상 밖).

### 3-4. 명령

| 명령 | 결과 |
|---|---|
| `pnpm --filter fe lint` (oxlint) | 통과 |
| `pnpm --filter fe typecheck` (tsc -b) | 통과 |
| `prettier --check` (바꾼 4파일) | `SignupInformationStep.tsx` 만 경고 — **기존 어긋남** (§2-2) |

lint · typecheck 는 컨벤션대로 **MR 직전 각 1회만** 실행했다.

### 3-5. 🔴 화면으로 못 본 것 — 5곳

| 문장 | 왜 |
|---|---|
| `SignupInformationStep` 3곳 (중복 확인 확인 중 · 실패 2종) | **가입 2단계에서 막힌다.** 지갑 연결이 필요하고 미리보기 브라우저에 MetaMask 가 없다 (`window.ethereum === undefined`) → 3단계(정보 입력)에 못 간다 |
| `SignupWalletStep` 2곳 (지갑 상태 확인 실패 · 요청 처리 실패) | 같은 이유. 지금 뜨는 것은 `NOT_INSTALLED` 분기(이미 요체)다 |
| `MyProfilePage` 조회·저장 실패 3곳 | 목업이 던지지 않는다 |
| `MyProfilePage:423` 묶인 포인트 설명 | 잔액과 인출 가능액이 다를 때만 뜬다. 목업 계정은 두 값이 같다 |
| `useWalletBinding` 3곳 | 실제 지갑 오류가 필요하다 |

**diff 로만 확인했다.** 전부 분기 없는 문자열 리터럴이다.

## 4. 남은 위험 · 아직 안 끝난 것

1. ⚠️ **개발자용 `throw` 2곳이 `입니다`체로 남아 있다** (§1-3). `-783` 결정의 연장이고
   **의도된 것이다.** `-788` 의 마지막 전수 검사에서 걸려도 미처리가 아니다
2. ⚠️ **약관·동의 본문 55곳**은 그대로다. 법적 문서라 별도 판단이 필요하다
3. ⚠️ **목업이 주는 문구가 `입니다`체다** (§3-2). `-783` · `-785` 와 같은 항목. BE 합의 후 별 티켓
4. 🔴 **기존 포맷 어긋남이 3건으로 늘었다** — `detailError.ts`(`-782`) ·
   `typedDataSigning.ts`(`-783`) · `SignupInformationStep.tsx`(이 티켓). 셋 다 내가 만든 것이
   아니라 되돌렸다. 근본 원인은 **`fe` 의 `lint` 가 oxlint 뿐이고 포맷을 검사하지 않는 것**이다
   (`package.json` 에 `format` 은 있으나 `--check` 스크립트가 없다). `fe/src` 전체로는
   **16파일**이 어긋나 있다 (2026-09-18 측정). **사용자 판단으로 지금은 넘긴다**
5. **화면으로 못 본 5곳** (§3-5). 지갑·목업 한계다
6. 남은 요체 티켓: `-787`(응모·AI) · `-788`(공통·나머지, 전수 검사 포함)
