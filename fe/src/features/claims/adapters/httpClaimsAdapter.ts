import type { ClaimsAdapter } from '@/features/claims/adapters/claimsAdapterPort'
import { fetchClaim, requestClaimIntent, submitClaim } from '@/features/claims/api/claimsApi'
import type {
  ClaimIntentRequest,
  ClaimSigningDocument,
  ClaimSubmitRequest,
  ClaimTxReceipt,
  MyClaim,
} from '@/features/claims/model/types'

export class HttpClaimsAdapter implements ClaimsAdapter {
  createIntent(request: ClaimIntentRequest): Promise<ClaimSigningDocument> {
    return requestClaimIntent(request)
  }

  submitClaim(request: ClaimSubmitRequest): Promise<ClaimTxReceipt> {
    return submitClaim(request)
  }

  getClaim(userId: string, eventId: string, signal?: AbortSignal): Promise<MyClaim> {
    return fetchClaim(userId, eventId, signal)
  }
}
