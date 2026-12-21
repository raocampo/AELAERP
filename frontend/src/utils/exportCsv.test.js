import { describe, expect, it } from 'vitest';
import { filasACsv } from './exportCsv';

describe('filasACsv', () => {
  it('escapa comillas y une con CRLF', () => {
    expect(filasACsv([['Sucursal', 'Total'], ['Sur "Centro"', 12.5], [null, undefined]]))
      .toBe('"Sucursal","Total"\r\n"Sur ""Centro""","12.5"\r\n"",""');
  });
});
