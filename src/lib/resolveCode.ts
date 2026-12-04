/**
 * Activation-code verification for risev-scan.
 *
 * Uses the signed-in superuser session (`pbAuth`) when available so operators
 * immediately see affiliate demo stand metadata (`remark`: e.g.
 * `AFFILIATE-2026-12 #001 cafe` -> `Stand #001 · Kopi & Co.`), and falls back
 * to the public stand resolver (`GET /api/risev/nfc/resolve?c=<CODE>`).
 *
 * Pre-paired affiliate demo stands (`plan === 'affiliate_demo'` or `RSVD-`
 * batch codes) are deliberately marked `available` so operators can write their
 * NFC tags during packing, while real retail stands already bound to a paying
 * merchant stay `redeemed` (blocked).
 */

import { currentAdmin, pb } from './pbAuth';

const RESOLVE_URL = 'https://api.risev.app/api/risev/nfc/resolve';

export type CodeStatus = 'available' | 'redeemed' | 'unknown' | 'invalid';

export interface DemoStandInfo {
  /** Zero-padded stand label, e.g. `#001`. */
  standNumber: string;
  /** Human-readable demo store name, e.g. `Kopi & Co.`. */
  storeName: string;
  /** Matching POS login phone shown on the under-base sticker, e.g. `011-9900 0001`. */
  posPhone: string;
  /** Matching POS password shown on the under-base sticker, e.g. `RisevDemo001`. */
  posPassword: string;
}

export interface CodeCheck {
  status: CodeStatus;
  /** Merchant name when the code is already bound. */
  merchantName?: string;
  plan?: string;
  quota?: number;
  /** Present when the code belongs to an affiliate demo showcase batch. */
  demoStand?: DemoStandInfo;
  /** Human-readable detail for the row. */
  detail: string;
  checkedAt: number;
}

interface ResolveResponse {
  success?: boolean;
  is_paired?: boolean;
  merchant_name?: string;
  plan?: string;
  quota?: number;
  is_demo?: boolean;
  message?: string;
}

const PERSONA_STORE_NAME: Record<string, string> = {
  cafe: 'Kopi & Co.',
  barber: 'Gaya Barbershop',
  salon: 'Glow Studio',
};

/**
 * Parse affiliate demo stand info from `activation_codes.remark`
 * (format: `AFFILIATE-2026-12 #001 cafe`). Returns undefined for normal retail
 * or reclaimed stands.
 */
export function parseDemoRemark(
  remark: string | undefined | null,
  code: string,
  plan?: string,
): DemoStandInfo | undefined {
  const cleanRemark = String(remark || '').trim();
  if (/\[reclaimed\]/i.test(cleanRemark)) return undefined;

  const isDemo =
    plan === 'affiliate_demo' ||
    code.toUpperCase().startsWith('RSVD-') ||
    /\bAFFILIATE\b/i.test(cleanRemark);
  if (!isDemo) return undefined;

  const match = /#(\d{1,3})(?:\s+(cafe|barber|salon))?/i.exec(cleanRemark);
  if (!match || !match[1]) return undefined;

  const padded = match[1].padStart(3, '0');
  const personaKey = (match[2] || '').toLowerCase();
  const storeName = PERSONA_STORE_NAME[personaKey] || 'Demo Store';

  return {
    standNumber: `#${padded}`,
    storeName,
    posPhone: `011-9900 0${padded}`,
    posPassword: `RisevDemo${padded}`,
  };
}

/**
 * Validate one code. Never throws: a network failure yields `unknown`, which
 * the UI shows as "not checked" rather than pretending the code is fine.
 */
export async function checkCode(code: string, signal?: AbortSignal): Promise<CodeCheck> {
  const checkedAt = Date.now();

  // 1. Prefer direct superuser lookup when signed in so we get `remark`
  //    (Stand #001..#100 + persona) even before/after demo provisioning.
  if (currentAdmin()) {
    try {
      const rec = await pb
        .collection('activation_codes')
        .getFirstListItem(pb.filter('code = {:code}', { code }), {
          requestKey: null,
          signal,
        });

      const plan = String(rec.plan || '');
      const quota = Number(rec.quota) || 500;
      const remark = String(rec.remark || '');
      const isRedeemed = Boolean(rec.is_redeemed);
      const redeemedBy = String(rec.redeemed_by || '');
      const demoStand = parseDemoRemark(remark, code, plan);

      if (demoStand || plan === 'affiliate_demo') {
        const label = demoStand
          ? `Demo Stand ${demoStand.standNumber} · ${demoStand.storeName}`
          : 'Affiliate Demo Stand';
        return {
          status: 'available',
          plan: plan || 'affiliate_demo',
          quota,
          demoStand,
          detail: label,
          checkedAt,
        };
      }

      if (isRedeemed && redeemedBy) {
        return {
          status: 'redeemed',
          plan,
          quota,
          detail: 'Already bound to a merchant',
          checkedAt,
        };
      }

      return {
        status: 'available',
        plan,
        quota,
        detail: plan
          ? `Unclaimed · ${plan}${quota ? ` · ${quota} members` : ''}`
          : 'Unclaimed and ready to write',
        checkedAt,
      };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return { status: 'unknown', detail: 'Check cancelled', checkedAt };
      }
      const status = (err as { status?: number }).status;
      if (status === 404) {
        return {
          status: 'invalid',
          detail: 'Code not found in PocketBase',
          checkedAt,
        };
      }
      // Any other error (e.g. expired admin token) falls through to public resolver.
    }
  }

  // 2. Fallback: public stand resolver.
  try {
    const res = await fetch(`${RESOLVE_URL}?c=${encodeURIComponent(code)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });

    if (res.status === 404) {
      return {
        status: 'invalid',
        detail: 'Code not found in PocketBase',
        checkedAt,
      };
    }

    if (!res.ok) {
      return {
        status: 'unknown',
        detail: `Resolver returned ${res.status}`,
        checkedAt,
      };
    }

    const data = (await res.json()) as ResolveResponse;

    if (data.is_demo || data.plan === 'affiliate_demo') {
      return {
        status: 'available',
        merchantName: data.merchant_name,
        plan: data.plan || 'affiliate_demo',
        quota: data.quota,
        detail: data.merchant_name
          ? `Demo Stand · ${data.merchant_name}`
          : 'Affiliate Demo Stand',
        checkedAt,
      };
    }

    if (data.is_paired) {
      return {
        status: 'redeemed',
        merchantName: data.merchant_name,
        plan: data.plan,
        quota: data.quota,
        detail: data.merchant_name
          ? `Already bound to ${data.merchant_name}`
          : 'Already bound to a merchant',
        checkedAt,
      };
    }

    return {
      status: 'available',
      plan: data.plan,
      quota: data.quota,
      detail: data.plan
        ? `Unclaimed · ${data.plan}${data.quota ? ` · ${data.quota} members` : ''}`
        : 'Unclaimed and ready to write',
      checkedAt,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { status: 'unknown', detail: 'Check cancelled', checkedAt };
    }
    return {
      status: 'unknown',
      detail: 'Offline — could not verify',
      checkedAt,
    };
  }
}
