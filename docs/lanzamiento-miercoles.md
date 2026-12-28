# Lanzamiento del miércoles 30 de diciembre, con S/100

**La oferta:** tu carta digital, gratis. **A quién:** negocios de comida de Lima que ya venden por WhatsApp. **A dónde llega el anuncio:** wabos.co/carta-digital → registro → carta publicada.

No usamos el número demo (llega en febrero) ni prometemos IA, boletas o pagos verificados en el anuncio. El objetivo es aprender, no recuperar los S/100: **¿cuántos negocios publican su carta?**

## Antes de encender (martes 29)

- [ ] Razón social y domicilio en las páginas legales.
- [ ] Un pago real de Básico (S/39) por Flow. Si falla, los primeros pagos se cobran por Yape y se activan en `/admin`.
- [ ] En un iPhone y un Android: abrir wabos.co/carta-digital **desde un enlace dentro de Facebook**, registrarse con correo, publicar una carta, pedir desde otro celular y aceptar el pedido.
- [ ] Página de Facebook de WABOS con logo, portada, enlace a wabos.co/carta-digital y Messenger activo. Messenger y support@wabos.co son el soporte hasta febrero.
- [ ] En Ads Manager → Facturación: **límite de gasto de la cuenta: S/84**. Si Meta agrega el IGV (18%), el cargo queda en S/99. Pregunta a tu contador qué te corresponde con RUC 10.
- [ ] Subir la campaña el martes: la revisión puede demorar cerca de un día.

## La campaña: una sola, un conjunto, dos anuncios

| Campo | Valor |
|---|---|
| Nombre | WABOS · Carta gratis · Lima · 2026-12 |
| Objetivo | Clientes potenciales → conversión en el **sitio web** |
| Píxel | WABOS Web · evento **Cliente potencial (Lead)**: tocar «Crear mi carta gratis» |
| Si Lead no aparece | Objetivo Tráfico → **Visitas a la página de destino** (nunca «clics en el enlace») |
| Presupuesto | S/14 al día, del conjunto |
| Días | Miércoles 30 dic, y del sábado 2 al miércoles 6 de enero (6 días × S/14 = S/84) |
| Pausa | 31 dic y 1 ene: los negocios de comida están llenos o cerrados |
| Lugar y edad | Lima Metropolitana y Callao, 23 a 55 |
| Sugerencias de público | Restaurantes, delivery de comida, pequeña empresa, administradores de páginas de Facebook |
| Ubicaciones | Advantage+ (automáticas) |
| Mejoras automáticas | Apagar música, textos generados y retoques del video |
| Botón | Registrarte |
| URL | `https://wabos.co/carta-digital` |
| Parámetros de URL | `utm_source=facebook&utm_medium=paid_social&utm_campaign=carta-2026-12&utm_content={{ad.name}}` |

¿Por qué no optimizar por registros? Con S/84 habrá muy pocos y Meta no aprendería. El toque en «Crear mi carta» pasa más veces y todavía muestra intención.

## Anuncio 1 · nombre: `video-carta`

Archivos: `anuncio-carta-9x16.mp4` (Reels e Historias) y `anuncio-carta-4x5.mp4` (Feed).

**Texto principal**
> ¿Qué tienes hoy? ¿Cuánto está? ¿Haces delivery? 📲
>
> Deja de mandar tu menú chat por chat. Crea tu carta digital gratis, comparte el enlace y recibe los pedidos en tu WhatsApp, con el total y la dirección.
>
> ✅ Gratis hasta 20 productos
> ✅ Sin tarjeta y sin comisión por pedido
> ✅ Tus clientes no instalan nada

**Título:** Tu carta digital, gratis
**Descripción:** Recibe pedidos en tu WhatsApp

## Anuncio 2 · nombre: `imagen-carta`

Archivo: `anuncio-carta-imagen-4x5.png`.

**Texto principal**
> Tu carta con fotos y precios, en un solo enlace. Lo compartes en tus estados y te piden por WhatsApp. Gratis hasta 20 productos, sin tarjeta.

**Título:** Crea tu carta gratis
**Descripción:** Sin comisión por pedido

## Lo gratis, que pesa más que los S/84

Meta diaria entre los dos: **15 negocios contactados y 2 cartas publicadas con ustedes al lado.** Primero conocidos y negocios del barrio. Mensajes uno por uno, nunca masivos.

> Hola, [nombre]. Vi que venden por WhatsApp. Hice una herramienta peruana para tener tu carta con fotos y precios en un enlace, y que el pedido te llegue armado al WhatsApp. Es gratis hasta 20 productos. ¿Te armo la tuya con 5 productos para que la veas?

Publicación para la Página, tu perfil y tus estados (con el video 9:16):

> Hoy abrimos WABOS 🇵🇪
> Si vendes por WhatsApp, ahora puedes tener tu carta digital gratis: subes tus productos, compartes el enlace y el pedido te llega armado.
> Somos nuevos y queremos que nos digas qué le falta. Pruébalo: wabos.co/carta-digital

A quien publique su carta, escríbele ese mismo día: «¿Ya la compartiste en tus estados? ¿Qué te faltó?»

## Qué mirar y qué hacer

Los registros por anuncio están en `/admin`, columna Origen; en Ads Manager, el evento `CartaPublished` dice quién llegó hasta el final.

| Cuándo | Si pasa esto | Haz esto |
|---|---|---|
| Miércoles en la noche | Hay clics y ninguna visita en el píxel | Pausa: la página o el píxel falló |
| Con S/28 gastados | Menos de 1% de clics en el enlace | Pausa el peor anuncio; el problema es el anuncio |
| Con S/42 gastados | Más de 60 visitas y ningún registro | Pausa todo; el problema es la página o el registro |
| Con S/84 gastados | Hay registros pero no publican | No pongas más plata: llámalos y arregla `/start` |
| Con S/84 gastados | 3 o más cartas publicadas por anuncios | Funciona: repite con lo que puedas |

No edites el conjunto entre revisiones. Estos cortes son criterios nuestros, no datos del mercado: con S/84 los números son una pista, no una prueba.

## Cómo llega la primera venta

La carta gratis es la entrada. Ofrece **Básico (S/39)** cuando alguien pase de 20 productos, quiera quitar «Hecho con WABOS» o pida más respuestas de IA. No la ofrezcas antes de que reciba su primer pedido.
