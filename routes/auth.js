const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crearMiddlewareAuth = require('../middleware/auth');

const ROLES = ['administrador', 'usuario'];

module.exports = (pool) => {
  const router = express.Router();
  const autenticar = crearMiddlewareAuth(pool);
  const secret = process.env.JWT_SECRET;

  router.post('/login', async (req, res) => {
    const { usuario, password } = req.body || {};
    if (typeof usuario !== 'string' || !usuario.trim()
      || typeof password !== 'string' || !password) {
      return res.status(400).json({ error: 'usuario y password son obligatorios.' });
    }

    try {
      const result = await pool.query(
        `SELECT id, usuario, nombre_completo, password_hash, rol, activo
         FROM usuarios
         WHERE LOWER(usuario) = LOWER($1)
         LIMIT 1`,
        [usuario.trim()]
      );
      const cuenta = result.rows[0];
      if (!cuenta || !cuenta.activo || !(await bcrypt.compare(password, cuenta.password_hash))) {
        return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
      }

      const token = jwt.sign({}, secret, {
        subject: String(cuenta.id),
        expiresIn: '8h',
      });
      res.json({
        token,
        usuario: {
          id: cuenta.id,
          usuario: cuenta.usuario,
          nombre_completo: cuenta.nombre_completo,
          rol: cuenta.rol,
        },
      });
    } catch (error) {
      console.error('Error iniciando sesión:', error);
      res.status(500).json({ error: 'No se pudo iniciar sesión.' });
    }
  });

  router.get('/me', autenticar, (req, res) => {
    res.json({ usuario: req.usuario });
  });

  router.post('/usuarios', autenticar, async (req, res) => {
    if (req.usuario.rol !== 'administrador') {
      return res.status(403).json({ error: 'Se requiere el rol de administrador.' });
    }

    const { usuario, nombre_completo, password } = req.body || {};
    const rol = req.body?.rol === undefined ? 'usuario' : req.body.rol;
    if (typeof usuario !== 'string' || !/^[a-zA-Z0-9._-]{3,32}$/.test(usuario.trim())) {
      return res.status(400).json({ error: 'usuario debe tener entre 3 y 32 caracteres: letras, números, punto, guion o guion bajo.' });
    }
    if (typeof nombre_completo !== 'string' || !nombre_completo.trim()) {
      return res.status(400).json({ error: 'nombre_completo es obligatorio.' });
    }
    if (typeof password !== 'string' || [...password].length < 8 || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(400).json({ error: 'password debe tener al menos 8 caracteres y no superar 72 bytes.' });
    }
    if (!ROLES.includes(rol)) {
      return res.status(400).json({ error: 'rol debe ser administrador o usuario.' });
    }

    try {
      const passwordHash = await bcrypt.hash(password, 12);
      const result = await pool.query(
        `INSERT INTO usuarios (usuario, nombre_completo, password_hash, rol)
         VALUES ($1, $2, $3, $4)
         RETURNING id, usuario, nombre_completo, rol, activo, creado_en`,
        [usuario.trim().toLowerCase(), nombre_completo.trim(), passwordHash, rol]
      );
      res.status(201).json({ usuario: result.rows[0] });
    } catch (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'Ese nombre de usuario ya está registrado.' });
      }
      console.error('Error creando usuario:', error);
      res.status(500).json({ error: 'No se pudo crear el usuario.' });
    }
  });

  return router;
};
