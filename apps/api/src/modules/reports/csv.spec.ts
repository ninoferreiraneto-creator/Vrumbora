import { describe, expect, it } from 'vitest';
import { csvCell } from './reports.service.js';

describe('csvCell', () => {
  it('quotes commas, quotes and new lines', () => {
    expect(csvCell('Luanda, Angola')).toBe('"Luanda, Angola"');
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(csvCell(null)).toBe('');
  });
  it('neutralises formulas but keeps negative numbers', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('-12.5')).toBe('-12.5');
    expect(csvCell(-3)).toBe('-3');
  });
});
