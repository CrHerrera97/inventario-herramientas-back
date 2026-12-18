# Autenticacion

## Configuracion inicial

1. Define `JWT_SECRET` en `.env` con un valor aleatorio de al menos 32 caracteres. No lo compartas ni lo subas al repositorio.
2. Ejecuta el esquema de `base de datos/usuarios.sql` contra la base de datos existente. En una base nueva, `base de datos/base_datos` ya incluye la tabla.
3. Configura temporalmente `BOOTSTRAP_ADMIN_USERNAME` y `BOOTSTRAP_ADMIN_PASSWORD` en `.env`, y ejecuta `npm run create-admin`.
4. Elimina las variables `BOOTSTRAP_ADMIN_*` de `.env` después de crear el administrador.

El comando de bootstrap solo crea un administrador cuando todavía no existe uno.

## Endpoints

- `POST /api/auth/login` recibe `{ "usuario": "...", "password": "..." }` y devuelve un JWT válido por 8 horas y los datos del usuario.
- `GET /api/auth/me` devuelve la cuenta asociada al token.
- `POST /api/auth/usuarios` permite a un administrador crear cuentas. Recibe `usuario` (3-32 letras, números, punto, guion o guion bajo), `password` (mínimo 8 caracteres y máximo 72 bytes) y, opcionalmente, `rol` (`usuario` o `administrador`). Por defecto crea usuarios normales.

Todas las rutas `/api` excepto el login y `/api/health/db` requieren `Authorization: Bearer <token>`. Las cuentas desactivadas no pueden iniciar sesión ni usar una sesión existente.
