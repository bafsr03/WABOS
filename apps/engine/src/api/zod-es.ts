import { z, ZodIssueCode, type ZodErrorMap } from 'zod';

// Spanish defaults for request validation. Every 400 from a zod parse is shown
// to the shop owner as a toast, so zod's English defaults ("Invalid email",
// "String must contain at least 1 character(s)") must never reach the screen.
// Messages written on a schema (e.g. the password-length one) still win: zod
// only falls back to this map when the schema didn't say anything.
export const spanishErrorMap: ZodErrorMap = (issue, ctx) => {
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === 'undefined' || issue.received === 'null') return { message: 'Falta un dato obligatorio' };
      return { message: 'Hay un dato con un formato que no corresponde' };
    case ZodIssueCode.invalid_string:
      if (issue.validation === 'email') return { message: 'El correo no es válido' };
      return { message: 'Hay un texto con un formato que no corresponde' };
    case ZodIssueCode.too_small:
      if (issue.type === 'string') {
        return { message: Number(issue.minimum) <= 1 ? 'Completa los campos obligatorios' : `Debe tener al menos ${issue.minimum} caracteres` };
      }
      if (issue.type === 'array') return { message: 'Agrega al menos un elemento' };
      if (issue.type === 'number') {
        return { message: issue.inclusive ? `El valor debe ser ${issue.minimum} o más` : `El valor debe ser mayor que ${issue.minimum}` };
      }
      return { message: 'El valor es demasiado pequeño' };
    case ZodIssueCode.too_big:
      if (issue.type === 'string') return { message: `Máximo ${issue.maximum} caracteres` };
      if (issue.type === 'number') return { message: `El valor no puede pasar de ${issue.maximum}` };
      return { message: 'El valor es demasiado grande' };
    case ZodIssueCode.invalid_enum_value:
    case ZodIssueCode.invalid_literal:
    case ZodIssueCode.invalid_union:
      return { message: 'Elige una opción válida' };
    case ZodIssueCode.not_finite:
      return { message: 'El número no es válido' };
    case ZodIssueCode.invalid_date:
      return { message: 'La fecha no es válida' };
    default:
      return { message: ctx.defaultError && issue.code === ZodIssueCode.custom ? ctx.defaultError : 'Datos inválidos' };
  }
};

z.setErrorMap(spanishErrorMap);
