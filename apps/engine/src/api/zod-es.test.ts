import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import './zod-es.js';

// The owner sees these as toasts: none of zod's English defaults may survive.
describe('Spanish validation messages', () => {
  const messages = (schema: z.ZodTypeAny, value: unknown) => {
    const r = schema.safeParse(value);
    return r.success ? [] : r.error.errors.map((e) => e.message);
  };

  it('translates the common failures', () => {
    expect(messages(z.string().email(), 'nope')).toEqual(['El correo no es válido']);
    expect(messages(z.string().min(1), '')).toEqual(['Completa los campos obligatorios']);
    expect(messages(z.object({ a: z.string() }), {})).toEqual(['Falta un dato obligatorio']);
    expect(messages(z.enum(['a', 'b']), 'c')).toEqual(['Elige una opción válida']);
    expect(messages(z.number().positive(), 0)).toEqual(['El valor debe ser mayor que 0']);
  });

  it('keeps messages written on the schema', () => {
    expect(messages(z.string().min(8, 'La contraseña debe tener al menos 8 caracteres'), 'abc'))
      .toEqual(['La contraseña debe tener al menos 8 caracteres']);
  });
});
