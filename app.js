// app.js — Servidor principal
require('dotenv').config();

const express = require('express');
const session = require('express-session');
const path = require('path');
const db = require('./db/conex_db');
const auth = require('./src/index');

const app = express();
const PORT = process.env.PORT || 3307;

//  Middlewares base 
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

//  Sesión 
app.use(session({
  secret: process.env.SESSION_SECRET || 'cambia-esto-en-produccion-por-favor',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    maxAge: 1000 * 60 * 60 * 24 * 7 // 7 días
  }
}));

//  Auth (passport + rutas /api/login, /api/register, /auth/google, /logout, /api/me) 
auth.initialize(app);

//  Archivos estáticos 
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.static(path.join(__dirname, 'src')));

//  Rutas de páginas 
app.get('/', (req, res) =>
  res.sendFile(path.join(__dirname, 'src/index.html')));

app.get('/login', (req, res) =>
  res.sendFile(path.join(__dirname, 'src/pages/login.html')));

app.get('/register', (req, res) =>
  res.sendFile(path.join(__dirname, 'src/pages/register.html')));

app.get('/Buscar_rutas', (req, res) =>
  res.sendFile(path.join(__dirname, 'src/pages/Buscar_rutas.html')));

app.get('/Agregar_rutas', (req, res) =>
  res.sendFile(path.join(__dirname, 'src/pages/agregar_ruta.html')));

app.get('/Seleccionar_coordenadas', (req, res) =>
  res.sendFile(path.join(__dirname, 'src/pages/selecionar_coordenadas.html')));

app.get('/header.html', (req, res) =>
  res.sendFile(path.join(__dirname, 'src/header.html')));

//  API: Estados y municipios 
app.get('/api/estados', async (req, res) => {
  try {
    const estados = await db.obtenerEstados();
    res.json(estados);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al obtener estados' });
  }
});

app.get('/api/estados/:estadoId/municipios', async (req, res) => {
  try {
    const municipios = await db.obtenerMunicipiosPorEstado(req.params.estadoId);
    res.json(municipios);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al obtener municipios' });
  }
});

//  API: Rutas 
// GET /api/rutas?estado_id=..&municipio_id=..
app.get('/api/rutas', async (req, res) => {
  try {
    const estadoId    = req.query.estado_id;
    const municipioId = req.query.municipio_id;
    const usuarioId   = (req.isAuthenticated && req.isAuthenticated()) ? req.user.id : null;

    if (!estadoId || !municipioId) {
      return res.status(400).json({ error: 'Se requieren estado_id y municipio_id' });
    }

    const rutas = await db.Obtener_Detalles_Ruta(estadoId, municipioId, usuarioId);

    // El frontend espera [ [rutas...] ] y filtra nulls
    res.json([Array.isArray(rutas) ? rutas.filter(Boolean) : []]);
  } catch (e) {
    console.error('Error en GET /api/rutas:', e);
    res.status(500).json({ error: 'Error al obtener rutas' });
  }
});

// POST /api/rutas — crear ruta (requiere login)
app.post('/api/rutas', auth.ensureLoggedIn, async (req, res) => {
  try {
    const {
      nombre, descripcion, is_public = true,
      estado_id, municipio_id, puntos
    } = req.body || {};

    if (!nombre || !estado_id || !municipio_id || !Array.isArray(puntos) || puntos.length === 0) {
      return res.status(400).json({ error: 'Faltan datos de la ruta' });
    }

    const usuarioId = req.user.id;
    const puntosJson = JSON.stringify(puntos);
    const razon = (req.body?.razon || '').trim();
    
    const result = await db.Insertar_Ruta(
      usuarioId, nombre, descripcion, razon,
      is_public, estado_id, municipio_id, puntosJson
    );

    res.json({ ok: true, ruta_id: result?.[0]?.ruta_id || result?.ruta_id });
  } catch (e) {
    console.error('Error al insertar ruta:', e);
    res.status(500).json({ error: e.message || 'Error al guardar ruta' });
  }
});

//  API: Admin 
app.get('/api/admin/rutas-pendientes', auth.ensureAdmin, async (req, res) => {
  try {
    const rutas = await db.obtenerRutasPendientes();
    res.json(rutas);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al obtener pendientes' });
  }
});

app.post('/api/admin/rutas/:id/aprobar', auth.ensureAdmin, async (req, res) => {
  try {
    await db.aprobarRuta(req.params.id, req.user.id);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/admin/rutas/:id/rechazar', auth.ensureAdmin, async (req, res) => {
  try {
    const motivo = (req.body?.motivo || '').trim();
    if (!motivo) return res.status(400).json({ error: 'Debes indicar un motivo' });
    await db.rechazarRuta(req.params.id, req.user.id, motivo);
    res.json({ ok: true });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: e.message });
  }
});

//  API: Perfil 
app.get('/api/me/stats', auth.ensureLoggedIn, async (req, res) => {
  try {
    const stats = await db.estadisticasUsuario(req.user.id);
    res.json(stats);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al obtener estadísticas' });
  }
});

app.put('/api/me', auth.ensureLoggedIn, async (req, res) => {
  try {
    const nombre = (req.body?.nombre || '').trim();
    if (!nombre) return res.status(400).json({ error: 'El nombre no puede estar vacío' });
    const user = await db.actualizarPerfil(req.user.id, nombre);
    // Refrescar la sesión
    req.login(user, () => res.json({ ok: true, user }));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al actualizar perfil' });
  }
});

app.delete('/api/me', auth.ensureLoggedIn, async (req, res) => {
  try {
    const confirm = (req.body?.confirm || '').trim();
    if (confirm !== 'ELIMINAR') {
      return res.status(400).json({ error: 'Confirmación inválida' });
    }
    await db.eliminarCuenta(req.user.id); 
    req.logout(() => req.session?.destroy(() => res.json({ ok: true })));
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Error al eliminar cuenta' });
  }
});
 
app.get('/admin', auth.ensureLoggedIn, (req, res) => {
  if (!req.user?.privilegios) return res.redirect('/');
  res.sendFile(path.join(__dirname, 'src/pages/admin.html'));
});

app.get('/perfil', auth.ensureLoggedIn, (req, res) =>
  res.sendFile(path.join(__dirname, 'src/pages/perfil.html')));



//  404 
app.use((req, res) => {
  res.status(404).send('Página no encontrada');
});

//  Error handler 
app.use((err, req, res, next) => {
  console.error('Error no manejado:', err);
  res.status(500).json({ error: 'Error interno del servidor' });
});

//  Iniciar servidor 
app.listen(PORT, () => {
  console.log(` http://localhost:${PORT}`);
});
