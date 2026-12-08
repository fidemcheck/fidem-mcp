export interface FidemAnswer {
  decision?: 'verified' | 'domain_proven' | 'not_verified' | 'fictitious_demo' | string;
  identity_verified?: boolean;
  error?: string;
  [key: string]: unknown;
}

export interface LookupOptions {
  /** Optional. With a key each answer carries a signed receipt. Defaults to process.env.FIDEM_API_KEY. */
  apiKey?: string;
  fetch?: typeof fetch;
  /** How long to wait while a first lookup of an unseen domain is in progress. Default 30. */
  maxWaitSeconds?: number;
}

export interface GuardOptions extends LookupOptions {
  /** 'block' (default) aborts unless verified; 'warn' never aborts. */
  mode?: 'block' | 'warn';
  /** Domains you already trust; no lookup. */
  allow?: string[];
  /** answer is null and mismatch is set when the host that answered the 402 and resource.url are unrelated domains. */
  onResult?: (r: {
    domain: string;
    answer: FidemAnswer | null;
    allowed: boolean;
    mismatch?: { responder: string; claimed: string };
  }) => void | Promise<void>;
  /** What to do when Fidem cannot be reached or rate-limits you. Default 'block'. */
  onError?: 'block' | 'allow';
  /** Reuse one answer per domain for this long. Default 600. */
  cacheSeconds?: number;
}

export interface FidemGuard {
  /** Hook for x402Client.onBeforePaymentCreation. */
  (context: { paymentRequired: { resource?: { url?: string } }; selectedRequirements?: unknown }): Promise<
    void | { abort: true; reason: string }
  >;
  /** Hook for x402HTTPClient.onPaymentRequired: remembers the host that answered the 402 so the guard checks that host. */
  onPaymentRequired(context: { paymentRequired: object; requestUrl: string }): Promise<void>;
}

/** Build the guard. Register it on x402Client.onBeforePaymentCreation and guard.onPaymentRequired on x402HTTPClient. */
export function fidemBeforePay(options?: GuardOptions): FidemGuard;

export function fidemLookup(domain: string, options?: LookupOptions): Promise<FidemAnswer>;
export function urlDomain(url: string | undefined | null): string | null;
export function sameSite(a: string, b: string): boolean;
export function resourceDomain(paymentRequired: { resource?: { url?: string } }): string | null;
export function isVerified(answer: FidemAnswer): boolean;
export default fidemBeforePay;
