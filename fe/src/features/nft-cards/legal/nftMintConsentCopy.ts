/**
 * 동의 제목 (S15P21A503-766).
 *
 * 본문은 옆의 `NftMintConsentText.tsx` 다. **문구는 이 폴더 밖으로 나가지 않는다** —
 * 뒤에 오는 일이 되돌릴 수 없어서, 여기 적힌 것이 곧 사용자가 알고 동의한 범위가 된다.
 *
 * 제목만 `.ts` 로 가른 것은 린트 규칙 때문이다 (`react(only-export-components)` — 컴포넌트
 * 파일이 상수를 함께 내보내면 fast refresh 가 깨진다). `signupInformationFields.ts` 가
 * 같은 이유로 갈라져 있다.
 *
 * 🔴 티켓이 요구한 **두 가지**가 이것이다. 하나로 합치지 않는다 — 사용자가 감수하는 것이
 * 서로 다르다.
 */
export const CONSENT_TITLES = {
  permanence: '민팅된 이미지는 삭제할 수 없습니다',
  externalTransfer: '원본 사진이 외부 서버로 전송됩니다',
} as const
