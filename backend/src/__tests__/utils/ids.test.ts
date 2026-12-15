import { toPositiveInt } from '../../utils/ids';

describe('toPositiveInt', () => {
  it('passes positive integers through unchanged', () => {
    expect(toPositiveInt(1)).toBe(1);
    expect(toPositiveInt(42)).toBe(42);
  });

  it('parses numeric strings, which is how pg returns bigint ids', () => {
    expect(toPositiveInt('1')).toBe(1);
    expect(toPositiveInt('42')).toBe(42);
    expect(toPositiveInt('0007')).toBe(7);
  });

  it('rejects zero, negative numbers and fractions', () => {
    expect(toPositiveInt(0)).toBeNull();
    expect(toPositiveInt('0')).toBeNull();
    expect(toPositiveInt(-1)).toBeNull();
    expect(toPositiveInt('-1')).toBeNull();
    expect(toPositiveInt(1.5)).toBeNull();
    expect(toPositiveInt('1.5')).toBeNull();
  });

  it('rejects values outside the safe integer range', () => {
    expect(toPositiveInt(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
    expect(toPositiveInt('9007199254740993')).toBeNull();
  });

  it('rejects non-numeric strings and non-primitive values', () => {
    expect(toPositiveInt('abc')).toBeNull();
    expect(toPositiveInt('')).toBeNull();
    expect(toPositiveInt(' ')).toBeNull();
    expect(toPositiveInt('12abc')).toBeNull();
    expect(toPositiveInt(null)).toBeNull();
    expect(toPositiveInt(undefined)).toBeNull();
    expect(toPositiveInt({ id: 1 })).toBeNull();
    expect(toPositiveInt([1])).toBeNull();
    expect(toPositiveInt(true)).toBeNull();
    expect(toPositiveInt(NaN)).toBeNull();
    expect(toPositiveInt(Infinity)).toBeNull();
  });
});
