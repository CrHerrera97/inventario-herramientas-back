# Autenticacion

## Configuracion inicial

1. Define `JWT_SECRET` en `.env` con un valor aleatorio de al menos 32 caracteres. No lo compartas ni lo subas al repositorio.
2. En una base existente, ejecuta este SQL para agregar el campo y completar las cuentas previas con su nombre de usuario:

   ```sql
   ALTER TABLE usuarios
     ADD COLUMN IF NOT EXISTS nombre_completo text;

   UPDATE usuarios
   SET nombre_completo = usuario
   WHERE nombre_completo IS NULL OR BTRIM(nombre_completo) = '';

   ALTER TABLE usuarios
     ALTER COLUMN nombre_completo SET NOT NULL;
   ```

   En una base nueva, `base de datos/base_datos` ya incluye la columna.
3. Configura temporalmente `BOOTSTRAP_ADMIN_USERNAME`, `BOOTSTRAP_ADMIN_FULL_NAME` y `BOOTSTRAP_ADMIN_PASSWORD` en `.env`, y ejecuta `npm run create-admin`.
4. Elimina las variables `BOOTSTRAP_ADMIN_*` de `.env` después de crear el administrador.

El comando de bootstrap solo crea un administrador cuando todavía no existe uno.

## Endpoints

- `POST /api/auth/login` recibe `{ "usuario": "...", "password": "..." }` y devuelve un JWT válido por 8 horas y los datos del usuario.
- `GET /api/auth/me` devuelve la cuenta asociada al token.
- `POST /api/auth/usuarios` permite a un administrador crear cuentas. Recibe `usuario` (3-32 letras, números, punto, guion o guion bajo), `nombre_completo`, `password` (mínimo 8 caracteres y máximo 72 bytes) y, opcionalmente, `rol` (`usuario` o `administrador`). Por defecto crea usuarios normales.

Todas las rutas `/api` excepto el login y `/api/health/db` requieren `Authorization: Bearer <token>`. Las cuentas desactivadas no pueden iniciar sesión ni usar una sesión existente.
