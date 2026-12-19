import { describe, expect, it } from 'vitest';
import {
  buildAmortisationSchedule,
  calculateEmi,
  type EmiInput,
} from '../../src/engine/index.js';
import { paise, signedPaise, sumP } from '../../src/shared/money.js';

describe('EMI and amortisation (EMI-01 to EMI-10)', () => {
  it('EMI-01: P = ₹10,00,000, 9% p.a., 240 months matches independent reference to the paisa', () => {
    /*
     * Independent verification methods run outside src/:
     *
     * Method 1 (Python decimal.Decimal, prec=40, ROUND_HALF_UP):
     *   from decimal import Decimal, getcontext, ROUND_HALF_UP
     *   getcontext().prec = 40
     *   P = Decimal("100000000")  # ₹10,00,000 in paise
     *   r = Decimal("9") / Decimal("12") / Decimal("100")
     *   factor = (Decimal(1) + r) ** 240
     *   emi = (P * r * factor) / (factor - Decimal(1))
     *   -> 899725.9558501730383718465119788979429893
     *   -> rounded half away from zero: 899726 paise (₹8,997.26)
     *
     * Method 2 (Python fractions.Fraction, exact rational):
     *   P = Fraction(100000000); r = Fraction(9, 1200)
     *   factor = (1 + r) ** 240
     *   emi = (P * r * factor) / (factor - 1)
     *   -> 899725.955850173... -> 899726 paise
     *
     * Method 3 (GNU bc -l, scale=40):
     *   scale=40; p=100000000; r=9/12/100; f=(1+r)^240; (p*r*f)/(f-1)
     *   -> 899725.9558501730383718465119788979429892857899 -> 899726 paise
     */
    const input: EmiInput = {
      principal: paise(100_000_000n),
      annualRatePercent: 9,
      tenureMonths: 240,
    };

    const emiResult = calculateEmi(input);
    expect(emiResult.ok).toBe(true);
    if (emiResult.ok) {
      expect(emiResult.value).toBe(paise(899_726n));
    }
  });

  it('EMI-02: zero rate, P = ₹1,20,000, n = 12 gives ₹10,000 instalment exactly', () => {
    const result = buildAmortisationSchedule({
      principal: paise(12_000_000n),
      annualRatePercent: 0,
      tenureMonths: 12,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.emi).toBe(paise(1_000_000n));
      expect(result.value.schedule).toHaveLength(12);
      for (const row of result.value.schedule) {
        expect(row.emi).toBe(paise(1_000_000n));
        expect(row.interest).toBe(paise(0n));
      }
      expect(result.value.totalRepayment).toBe(paise(12_000_000n));
    }
  });

  it('EMI-03: zero rate, P = 100 paise, n = 3 has instalments summing to exactly 100 paise', () => {
    const result = buildAmortisationSchedule({
      principal: paise(100n),
      annualRatePercent: 0,
      tenureMonths: 3,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.schedule.map((row) => row.emi)).toEqual([
        paise(33n),
        paise(33n),
        paise(34n),
      ]);
      expect(sumP(result.value.schedule.map((row) => row.emi))).toBe(paise(100n));
      expect(result.value.totalRepayment).toBe(paise(100n));
    }
  });

  it('EMI-04: amortisation principal parts sum exactly to principal', () => {
    const principal = paise(100_000_000n);
    const result = buildAmortisationSchedule({
      principal,
      annualRatePercent: 9,
      tenureMonths: 240,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const principalSum = sumP(result.value.schedule.map((row) => row.principal));
      expect(principalSum).toBe(principal);
      expect(result.value.totalInterest).toBe(result.value.totalRepayment - principal);
    }
  });

  it('EMI-05: final outstanding balance is exactly zero', () => {
    const result = buildAmortisationSchedule({
      principal: paise(100_000_000n),
      annualRatePercent: 8.75,
      tenureMonths: 180,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const lastRow = result.value.schedule[result.value.schedule.length - 1];
      expect(lastRow?.closingBalance).toBe(paise(0n));
    }
  });

  it('EMI-06: P = 0 returns typed error INVALID_PRINCIPAL', () => {
    const result = calculateEmi({
      principal: paise(0n),
      annualRatePercent: 9,
      tenureMonths: 120,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_PRINCIPAL');
    }
  });

  it('EMI-07: P < 0 returns typed error INVALID_PRINCIPAL', () => {
    const result = calculateEmi({
      principal: signedPaise(-100_000n),
      annualRatePercent: 9,
      tenureMonths: 120,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_PRINCIPAL');
    }
  });

  it('EMI-08: n = 0, n = -1, n = 12.5 return typed error INVALID_TENURE', () => {
    for (const tenureMonths of [0, -1, 12.5]) {
      const result = calculateEmi({
        principal: paise(1_000_000n),
        annualRatePercent: 9,
        tenureMonths,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_TENURE');
      }
    }
  });

  it('EMI-09: n = 481 returns typed error TENURE_OUT_OF_RANGE', () => {
    const result = calculateEmi({
      principal: paise(1_000_000n),
      annualRatePercent: 9,
      tenureMonths: 481,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('TENURE_OUT_OF_RANGE');
    }
  });

  it('EMI-10: rate = -1 or 31 returns typed error INVALID_RATE', () => {
    for (const annualRatePercent of [-1, 31]) {
      const result = calculateEmi({
        principal: paise(1_000_000n),
        annualRatePercent,
        tenureMonths: 120,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID_RATE');
      }
    }
  });
});
