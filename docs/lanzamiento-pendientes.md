# Lanzamiento: lo que solo puede hacer el dueño

El código está en la rama `launch/pedidos`. Estos pasos necesitan tus cuentas o tu celular.

## 1. Antes de publicar los precios nuevos

La app y la web muestran S/39 (Básico) y S/79 (Avanzado). Quien ya pagaba conserva S/29 y S/69 al renovar por Flow o Yape.

- [ ] Mira qué cobra hoy la producción: `BILLING_PROVIDER` en el `.env` del servidor. Con Flow o Yape manual no hay nada que cambiar: el precio sale del código.
- [ ] Si sigue **Lemon Squeezy**, cambia ahí el precio mensual de Básico (variante 2395724) y Avanzado (2395723). Si no, la web dirá S/39 y el cobro será de S/29.
- [ ] Haz una compra de prueba y confirma que el total cobrado es el que muestra la web.
- [x] Reemplaza `[RAZÓN SOCIAL]` y `[DOMICILIO]` en las páginas legales: ahora la política de privacidad también cubre a quienes piden por la carta.

## 2. Boletas y facturas, antes de anunciarlas

Están hechas según el manual JSON de Nubefact y probadas contra un simulador, **no contra Nubefact**. Por eso están ocultas: las tiendas ven «próximamente» y la web no las menciona. Solo se llega con el enlace directo `/settings?tab=boletas`.

- [ ] Abre una cuenta de prueba en <https://www.nubefact.com/registro> y activa **API (Integración)**.
- [ ] En WABOS abre `app.wabos.co/settings?tab=boletas`. Pega la ruta y el token.
- [ ] Emite una boleta sin documento, una con DNI, una con descuento y una factura con RUC. Compara cada PDF con la venta.
- [ ] Anula una boleta y una factura. El estado debe pasar a «Anulada».
- [ ] Anota cuánto tarda SUNAT en aceptar una boleta y qué muestra WABOS mientras tanto.
- [ ] Pide a un contador que revise un PDF gravado y uno exonerado.
- [ ] Cuando todo pase: cambia `SUNAT_OPEN` a `true` en `apps/dashboard/components/documents/types.ts`, anúncialo en la web y recién ahí evalúa subir a S/49, S/99 y S/179.

Costo para la tienda: el plan de integración de Nubefact figura desde S/70 al mes con IGV (<https://www.nubefact.com/precios>, visto el 28/12/2026). Es más que Básico, así que ofrécelo solo a quien ya tiene que emitir. Con varias tiendas, pide cotización de revendedor: <https://www.nubefact.com/revendedor>.

## 3. Conexión oficial de WhatsApp: empieza el trámite, no el desarrollo

Sirve para que una tienda use la app WhatsApp Business y WABOS con el mismo número y con permiso de Meta. Constrúyelo cuando tiendas que pagan lo pidan. El trámite demora, por eso conviene empezarlo ya.

- [ ] Junta los documentos del negocio: RUC, nombre legal, dirección y un recibo o estado de cuenta que coincidan. Confirma en el propio formulario si aceptan un RUC 10 (persona natural).
- [ ] En <https://business.facebook.com> abre el portafolio de WABOS que ya creaste y revisa que tenga esos mismos datos.
- [ ] Completa la **verificación del negocio**. Va antes de la revisión de la app.
- [ ] En <https://developers.facebook.com> crea una app de tipo negocio, agrega WhatsApp y sigue los pasos de Tech Provider: <https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers>
- [ ] Para la revisión de la app piden dos videos: uno enviando un mensaje y otro creando una plantilla.

Lo que la tienda debe saber si la usa (<https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users>):

- Necesita la app WhatsApp Business actualizada. No sirve WhatsApp normal.
- Paga a Meta directamente, con su tarjeta, lo que pase de lo gratuito.
- Pierde las listas de difusión, y los grupos no se sincronizan.

## 4. En un celular real

- [ ] iPhone y Android: registro, tres productos con foto, publicar la carta y compartirla en un estado.
- [ ] Pedir desde otro celular, aceptar, cobrar y entregar.
- [ ] Activar los avisos y confirmar que llega el de «pedido nuevo» con la app cerrada.
- [ ] Con un número vinculado: que el pedido entre por el chat y no se duplique.
