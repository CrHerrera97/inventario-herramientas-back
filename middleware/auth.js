const jwt = require('jsonwebtoken');

function obtenerSecretoJwt() {
  const secret = process.env.JWT_SECRET;
  if (typeof secret !== 'string' || secret.length < 32) {
    throw new Error('JWT_SECRET debe estar configurado con al menos 32 caracteres.');
  }
  return secret;
}

module.exports = (pool) => {
  const secret = obtenerSecretoJwt();

  return async (req, res, next) => {
    const authorization = req.get('authorization');
    const match = typeof authorization === 'string'
      ? authorization.match(/^Bearer\s+(.+)$/i)
      : null;
    if (!match) {
      return res.status(401).json({ error: 'Se requiere autenticación.' });
    }

    let payload;
    try {
      payload = jwt.verify(match[1], secret);
    } catch (error) {
      return res.status(401).json({ error: 'La sesión no es válida o ha expirado.' });
    }

    if (!payload || typeof payload !== 'object' || !/^[1-9]\d*$/.test(payload.sub)) {
      return res.status(401).json({ error: 'La sesión no es válida o ha expirado.' });
    }

    try {
      const result = await pool.query(
        'SELECT id, usuario, nombre_completo, rol, activo FROM usuarios WHERE id = $1',
        [payload.sub]
      );
      if (!result.rowCount || !result.rows[0].activo) {
        return res.status(401).json({ error: 'La cuenta no está activa.' });
      }

      req.usuario = result.rows[0];
      next();
    } catch (error) {
      console.error('Error verificando la sesión:', error);
      res.status(500).json({ error: 'No se pudo verificar la sesión.' });
    }
  };
};

module.exports.obtenerSecretoJwt = obtenerSecretoJwt;
