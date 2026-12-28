// www.wabos.co → wabos.co. The server only has certificates for the names it serves.
export default {
  fetch(req) {
    const url = new URL(req.url);
    url.protocol = 'https:'; url.hostname = 'wabos.co'; url.port = '';
    return Response.redirect(url.href, 301);
  },
};
