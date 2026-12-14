import { renderOg, OG_SIZE, OG_CONTENT_TYPE } from '@/lib/og';

export const alt = 'Precios de WABOS — desde S/29 al mes, IGV incluido';
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default function OG() {
  return renderOg({
    title: 'Un plan para cada etapa de tu negocio',
    subtitle: 'Desde S/29 al mes. En soles, IGV incluido, sin permanencia.',
    footer: 'Básico S/29 · Avanzado S/69 · Pro S/139 · Empresarial desde S/379',
  });
}
