// Buzón de Mis finanzas (Cloudflare Worker + D1)
//
// El atajo del iPhone envía aquí cada SMS o correo del banco y la app los recoge al abrirse.
// Cada persona tiene su propia clave secreta: solo ve y borra sus propios mensajes.
// En la base de datos no se guarda la clave, solo una huella (hash) de ella.
// Los mensajes se borran cuando la app los recoge, y los que nadie recoja se borran a los 14 días.
//
// Rutas:
//   POST /in    { "clave": "...", "texto": "..." }   ← lo usa el atajo
//   GET  /out   cabecera X-Clave                       ← lo usa la app
//   POST /ack   { "clave": "...", "ids": [1,2,3] }     ← la app confirma lo que ya guardó

const ORIGEN = 'https://martinadrianmol.github.io'; // dónde vive la app
const MAX_TEXTO = 2000;    // caracteres por mensaje
const MAX_DIA = 300;       // mensajes por clave en 24 h (protege el plan gratis)
const DIAS_GUARDA = 14;    // días que espera un mensaje antes de borrarse solo

let listo = false;
async function preparar(db) {
  if (listo) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, owner TEXT NOT NULL, texto TEXT NOT NULL, ts INTEGER NOT NULL)'),
    db.prepare('CREATE INDEX IF NOT EXISTS msgs_owner ON msgs (owner, id)'),
  ]);
  listo = true;
}

async function huella(clave) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('mis-finanzas:' + clave));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

const cors = {
  'Access-Control-Allow-Origin': ORIGEN,
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Clave',
  'Access-Control-Max-Age': '86400',
};
const resp = (data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
});

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(req.url);
    const ruta = url.pathname.replace(/\/+$/, '') || '/';
    if (ruta === '/') return resp({ ok: true, app: 'mis-finanzas-buzon' });
    if (!env.DB) return resp({ error: 'Falta conectar la base de datos: agrega un binding D1 llamado DB.' }, 500);

    let body = {};
    if (req.method === 'POST') {
      const t = await req.text();
      if (t.length > 8000) return resp({ error: 'Mensaje muy largo' }, 413);
      try { body = t ? JSON.parse(t) : {}; } catch { body = {}; }
      if (!body || typeof body !== 'object') body = {};
    }
    // Se quitan espacios, saltos de línea o signos que a veces quedan al pegar la clave.
    const clave = String(req.headers.get('X-Clave') || body.clave || body.Clave || '').replace(/[^A-Za-z0-9]/g, '');
    if (clave.length < 24 || clave.length > 64) return resp({ error: 'Clave inválida', largo: clave.length }, 401);

    const db = env.DB;
    await preparar(db);
    const owner = await huella(clave);

    if (ruta === '/in' && req.method === 'POST') {
      let texto = body.texto ?? body.Texto ?? body.text ?? body.Text;
      if (texto && typeof texto === 'object') texto = JSON.stringify(texto);
      texto = String(texto ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO);
      if (texto.length < 4) return resp({ error: 'Mensaje vacío' }, 400);
      const { n } = await db.prepare('SELECT COUNT(*) AS n FROM msgs WHERE owner = ? AND ts > ?').bind(owner, Date.now() - 864e5).first();
      if (n >= MAX_DIA) return resp({ error: 'Demasiados mensajes hoy' }, 429);
      await db.prepare('INSERT INTO msgs (owner, texto, ts) VALUES (?, ?, ?)').bind(owner, texto, Date.now()).run();
      return resp({ ok: true });
    }

    if (ruta === '/out' && req.method === 'GET') {
      const { results } = await db.prepare('SELECT id, texto, ts FROM msgs WHERE owner = ? ORDER BY id LIMIT 90').bind(owner).all();
      return resp({ mensajes: results || [] });
    }

    if (ruta === '/ack' && req.method === 'POST') {
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(Number).filter(Number.isInteger).slice(0, 90);
      if (ids.length) {
        await db.prepare(`DELETE FROM msgs WHERE owner = ? AND id IN (${ids.map(() => '?').join(',')})`).bind(owner, ...ids).run();
      }
      return resp({ ok: true, borrados: ids.length });
    }

    return resp({ error: 'No encontrado' }, 404);
  },

  // Limpieza diaria (si activas el Cron Trigger): borra lo que nadie recogió en 14 días.
  async scheduled(evento, env) {
    if (!env.DB) return;
    await preparar(env.DB);
    await env.DB.prepare('DELETE FROM msgs WHERE ts < ?').bind(Date.now() - DIAS_GUARDA * 864e5).run();
  },
};
