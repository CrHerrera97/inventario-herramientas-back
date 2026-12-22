const assert = require('node:assert/strict');
const http = require('node:http');
const test = require('node:test');
const express = require('express');
const bcrypt = require('bcryptjs');
const crearRutasAuth = require('../routes/auth');
const crearMiddlewareAuth = require('../middleware/auth');

test('username login returns a token and protects user creation', async () => {
  process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
  const usuarios = [
    {
      id: '1',
      usuario: 'admin',
      nombre_completo: 'Administrador Principal',
      password_hash: await bcrypt.hash('admin-password', 4),
      rol: 'administrador',
      activo: true,
    },
    {
      id: '2',
      usuario: 'operador',
      nombre_completo: 'Usuario Operador',
      password_hash: await bcrypt.hash('operator-password', 4),
      rol: 'usuario',
      activo: true,
    },
  ];

  const pool = {
    async query(sql, values) {
      if (sql.includes('WHERE LOWER(usuario) = LOWER($1)')) {
        const usuario = usuarios.find((item) => item.usuario.toLowerCase() === values[0].toLowerCase());
        return { rows: usuario ? [usuario] : [], rowCount: usuario ? 1 : 0 };
      }
      if (sql.includes('WHERE id = $1')) {
        const usuario = usuarios.find((item) => item.id === values[0]);
        return {
          rows: usuario ? [{
            id: usuario.id,
            usuario: usuario.usuario,
            nombre_completo: usuario.nombre_completo,
            rol: usuario.rol,
            activo: usuario.activo,
          }] : [],
          rowCount: usuario ? 1 : 0,
        };
      }
      if (sql.includes('INSERT INTO usuarios')) {
        const [usuario, nombre_completo, password_hash, rol] = values;
        const creado = {
          id: String(usuarios.length + 1),
          usuario,
          nombre_completo,
          password_hash,
          rol,
          activo: true,
        };
        usuarios.push(creado);
        return { rows: [creado], rowCount: 1 };
      }
      throw new Error(`Consulta inesperada: ${sql}`);
    },
  };

  const app = express();
  app.use(express.json());
  app.use('/api/auth', crearRutasAuth(pool));
  app.use('/api', crearMiddlewareAuth(pool));
  app.get('/api/private', (req, res) => res.json({ ok: true }));

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ usuario: 'ADMIN', password: 'admin-password' }),
    });
    assert.equal(login.status, 200);
    const loginData = await login.json();
    const { token } = loginData;
    assert.ok(token);
    assert.equal(loginData.usuario.nombre_completo, 'Administrador Principal');

    const currentUser = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(currentUser.status, 200);
    assert.equal((await currentUser.json()).usuario.nombre_completo, 'Administrador Principal');

    const privateRoute = await fetch(`${baseUrl}/api/private`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(privateRoute.status, 200);

    const anonymousRoute = await fetch(`${baseUrl}/api/private`);
    assert.equal(anonymousRoute.status, 401);

    const createdUser = await fetch(`${baseUrl}/api/auth/usuarios`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        usuario: 'nuevo_usuario',
        nombre_completo: 'Nuevo Usuario',
        password: 'new-password',
      }),
    });
    assert.equal(createdUser.status, 201);
    assert.equal((await createdUser.json()).usuario.usuario, 'nuevo_usuario');
    assert.equal(usuarios[2].nombre_completo, 'Nuevo Usuario');
    assert.notEqual(usuarios[2].password_hash, 'new-password');

    const userLogin = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ usuario: 'operador', password: 'operator-password' }),
    });
    const { token: userToken } = await userLogin.json();
    const forbiddenCreate = await fetch(`${baseUrl}/api/auth/usuarios`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${userToken}`,
      },
      body: JSON.stringify({
        usuario: 'otro_usuario',
        nombre_completo: 'Otro Usuario',
        password: 'another-password',
      }),
    });
    assert.equal(forbiddenCreate.status, 403);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
