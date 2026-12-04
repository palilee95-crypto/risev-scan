import { describe, expect, it } from 'vitest';
import { parseDemoRemark } from './resolveCode';

describe('parseDemoRemark', () => {
  it('parses cafe, barber, and salon affiliate demo remarks', () => {
    expect(parseDemoRemark('AFFILIATE-2026-12 #001 cafe', 'RSVD-G3R2-KZEC', 'affiliate_demo')).toEqual({
      standNumber: '#001',
      storeName: 'Kopi & Co.',
      posPhone: '011-9900 0001',
      posPassword: 'RisevDemo001',
    });

    expect(parseDemoRemark('AFFILIATE-2026-12 #042 barber', 'RSVD-AAAA-BBBB', 'stand_bundle')).toEqual({
      standNumber: '#042',
      storeName: 'Gaya Barbershop',
      posPhone: '011-9900 0042',
      posPassword: 'RisevDemo042',
    });

    expect(parseDemoRemark('AFFILIATE-2026-12 #100 salon', 'RSVD-N7GF-TY9G', 'affiliate_demo')).toEqual({
      standNumber: '#100',
      storeName: 'Glow Studio',
      posPhone: '011-9900 0100',
      posPassword: 'RisevDemo100',
    });
  });

  it('ignores normal retail codes and reclaimed stands', () => {
    expect(parseDemoRemark('TikTok Shop batch 4', 'RSV-8K2P-9M4X', 'stand_bundle')).toBeUndefined();
    expect(
      parseDemoRemark('AFFILIATE-2026-12 #001 cafe [reclaimed]', 'RSVD-G3R2-KZEC', 'stand_bundle'),
    ).toBeUndefined();
  });
});
