import { renderOg, OG_SIZE, OG_CONTENT_TYPE } from '@/lib/og';

export const alt = 'Precios de WABOS — gratis para empezar y desde S/39 al mes, IGV incluido';
export const size = OG_SIZE;
export const contentType = OG_CONTENT_TYPE;

export default function OG() {
  return renderOg({
    title: 'Un plan para cada etapa de tu negocio',
    subtitle: 'Gratis para empezar. Luego desde S/39 al mes, IGV incluido, sin permanencia.',
    footer: 'Básico S/39 · Avanzado S/79 · Pro S/139 · Empresarial desde S/379',
  });
}
