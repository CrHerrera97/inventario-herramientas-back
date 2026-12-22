require('dotenv').config();

const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

async function main() {
  const {
    BOOTSTRAP_ADMIN_USERNAME,
    BOOTSTRAP_ADMIN_FULL_NAME,
    BOOTSTRAP_ADMIN_PASSWORD,
  } = process.env;
  if (!BOOTSTRAP_ADMIN_USERNAME?.trim()
    || !/^[a-zA-Z0-9._-]{3,32}$/.test(BOOTSTRAP_ADMIN_USERNAME.trim())
    || !BOOTSTRAP_ADMIN_FULL_NAME?.trim()
    || !BOOTSTRAP_ADMIN_PASSWORD
    || [...BOOTSTRAP_ADMIN_PASSWORD].length < 8
    || Buffer.byteLength(BOOTSTRAP_ADMIN_PASSWORD, 'utf8') > 72) {
    throw new Error(
      'Configura BOOTSTRAP_ADMIN_USERNAME (3-32 letras, números, punto, guion o guion bajo), BOOTSTRAP_ADMIN_FULL_NAME y BOOTSTRAP_ADMIN_PASSWORD (mínimo 8 caracteres y máximo 72 bytes).'
    );
  }

  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  try {
    const existingAdmin = await pool.query(
      "SELECT id FROM usuarios WHERE rol = 'administrador' LIMIT 1"
    );
    if (existingAdmin.rowCount) {
      throw new Error('Ya existe un administrador; crea usuarios adicionales desde POST /api/auth/usuarios.');
    }

    const passwordHash = await bcrypt.hash(BOOTSTRAP_ADMIN_PASSWORD, 12);
    await pool.query(
      `INSERT INTO usuarios (usuario, nombre_completo, password_hash, rol)
       VALUES ($1, $2, $3, 'administrador')`,
      [
        BOOTSTRAP_ADMIN_USERNAME.trim().toLowerCase(),
        BOOTSTRAP_ADMIN_FULL_NAME.trim(),
        passwordHash,
      ]
    );
    console.log('Administrador creado correctamente.');
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error('No se pudo crear el administrador:', error.message);
  process.exitCode = 1;
});
