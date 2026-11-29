import type { Tool } from 'ai';

export interface FidemAnswer {
  schema?: string;
  domain?: string;
  checked_at?: string;
  decision?: 'verified' | 'domain_proven' | 'fictitious_demo' | 'revoked' | 'expired' | 'invalid_file' | 'in_review' | 'not_verified' | 'no_data';
  identity_verified?: boolean;
  level?: 'merchant_verified' | 'public_lookup';
  lookup_status?: 'complete' | 'in_progress' | 'busy';
  retry_after_seconds?: number;
  mvf_file?: Record<string, unknown>;
  company?: Record<string, unknown>;
  /** Only with an API key, on complete answers: a compact JWS signed with Fidem's receipt key. Check it with verifyReceipt. */
  receipt?: { jws: string; kid: string; jwks: string; profile: string; note?: string };
  error?: string;
  [key: string]: unknown;
}

export interface FidemOptions {
  /** fetch to use (defaults to globalThis.fetch). */
  fetch?: typeof globalThis.fetch;
  /** How long to keep asking while the first lookup of a domain is still running. Default 45. */
  maxWaitSeconds?: number;
  signal?: AbortSignal;
  /** Fidem API key (fk_...). Defaults to process.env.FIDEM_API_KEY. With it, answers carry a signed receipt. */
  apiKey?: string;
}

export function fidemCheck(domain: string, options?: FidemOptions): Promise<FidemAnswer>;
export function isVerified(answer: FidemAnswer | null | undefined): boolean;
export function checkShop(options?: Omit<FidemOptions, 'signal'>): Tool<{ domain: string }, FidemAnswer>;
export interface MerchantIdentityResult {
  route: 'identity_ok' | 'escalate' | 'block';
  decision?: 'verified' | 'domain_proven' | 'in_review' | 'not_verified' | 'expired' | 'revoked' | 'invalid_file' | 'fictitious_demo';
  assurance?: 'representation_proven' | 'register_matched' | 'domain_controlled' | 'none';
  representationProven?: boolean;
  entity?: Record<string, unknown> | null;
  expiresAt?: string;
  claims?: Record<string, unknown>;
  /** Why the route is escalate when there is no usable claim. */
  reason?: string;
  /** Code of the check that rejected the claim: malformed, unknown_kid, invalid_signature, non_canonical_payload, invalid_claims, not_yet_valid, expired, wrong_domain. */
  rejected?: string;
}

export interface MerchantIdentityOptions {
  /** Ask the person unless the company also proved representation. Default false. */
  requireRepresentation?: boolean;
  /** Pinned Fidem key set (https://fidemcheck.com/.well-known/jwks.json). Fetched when omitted. */
  jwks?: { keys: Array<Record<string, unknown>> };
  fetch?: typeof globalThis.fetch;
  /** Seconds since the epoch, for tests. */
  now?: number;
  signal?: AbortSignal;
}

export class MerchantIdentityError extends Error { code: string; }
/** Fetch and verify Fidem's signed merchant-identity claim, then route: it says who operates the domain, not who may receive the money. */
export function verifyMerchantIdentity(domain: string, options?: MerchantIdentityOptions): Promise<MerchantIdentityResult>;
export function verifyClaim(jws: string, jwks: { keys: Array<Record<string, unknown>> }, now?: number): Record<string, unknown>;
export function route(claims: Record<string, unknown>, options?: { requireRepresentation?: boolean }): 'identity_ok' | 'escalate' | 'block';
export function jcs(value: unknown, options?: { floats?: boolean }): string;
/** Check the signed receipt of an answer made with an API key. Resolves to the receipt claims or throws MerchantIdentityError. */
export function verifyReceipt(answer: FidemAnswer, options?: { jwks?: { keys: Array<Record<string, unknown>> }; fetch?: typeof globalThis.fetch }): Promise<Record<string, unknown>>;
export const RECEIPTS_JWKS_URL: string;
export const TYP_RECEIPT: string;
export const PROFILE_RECEIPT: string;
export const ISSUER: string;
export const SIGNAL: string;
export const PROFILE: string;
export const TYP: string;
export default checkShop;
