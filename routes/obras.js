const express = require('express');

module.exports = (pool) => {
  const router = express.Router();

  async function asegurarEsquema() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS proyectos (
        id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        nombre text NOT NULL,
        activo boolean NOT NULL DEFAULT true,
        creado_en timestamptz NOT NULL DEFAULT now()
      )
    `);
    await pool.query(`
      ALTER TABLE proyectos
        ADD COLUMN IF NOT EXISTS nombre text,
        ADD COLUMN IF NOT EXISTS activo boolean NOT NULL DEFAULT true,
        ADD COLUMN IF NOT EXISTS creado_en timestamptz NOT NULL DEFAULT now(),
        ADD COLUMN IF NOT EXISTS responsable_id bigint REFERENCES responsables(id)
    `);
    await pool.query('ALTER TABLE proyectos DROP COLUMN IF EXISTS direccion');
  }

  function esIdOpcionalValido(valor) {
    if (valor === undefined || valor === null) return true;
    if (typeof valor === 'number') {
      return Number.isSafeInteger(valor) && valor > 0;
    }
    return typeof valor === 'string' && /^[1-9]\d*$/.test(valor);
  }

  async function validarResponsable(responsableId) {
    if (responsableId === undefined || responsableId === null) return null;

    const id = Number(responsableId);
    const resultado = await pool.query(
      'SELECT id FROM responsables WHERE id = $1',
      [id]
    );
    return resultado.rowCount ? resultado.rows[0] : undefined;
  }

  function validarId(req, res, next) {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'El ID de la obra no es válido.' });
    }
    req.obraId = id;
    next();
  }

  function validarCuerpo(req, res, next) {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON.' });
    }
    next();
  }

  router.use(async (req, res, next) => {
    try {
      await asegurarEsquema();
      next();
    } catch (error) {
      console.error('Error preparando la tabla de obras:', error);
      res.status(500).json({ error: 'No se pudo preparar la tabla de obras.' });
    }
  });

  router.get('/', async (req, res) => {
    try {
      const { activo } = req.query;
      let consulta = `
        SELECT id, nombre, activo, creado_en, responsable_id
        FROM proyectos
      `;
      const parametros = [];

      if (activo !== undefined) {
        if (activo !== 'true' && activo !== 'false') {
          return res.status(400).json({ error: 'activo debe ser true o false.' });
        }
        parametros.push(activo === 'true');
        consulta += ' WHERE activo = $1';
      }

      consulta += ' ORDER BY nombre ASC';

      const resultado = await pool.query(consulta, parametros);
      res.json({ obras: resultado.rows });
    } catch (error) {
      console.error('Error consultando obras:', error);
      res.status(500).json({ error: 'No se pudieron cargar las obras.' });
    }
  });

  async function crearObra(req, res) {
    const body = req.body;
    const nombre = body.nombre;
    const activo = body.activo === undefined ? true : body.activo;
    const responsableId = body.responsable_id;

    if (typeof nombre !== 'string' || !nombre.trim()) {
      return res.status(400).json({ error: 'nombre es obligatorio.' });
    }
    if (typeof activo !== 'boolean') {
      return res.status(400).json({ error: 'activo debe ser verdadero o falso.' });
    }
    if (!esIdOpcionalValido(responsableId)) {
      return res.status(400).json({ error: 'responsable_id no es válido.' });
    }

    try {
      if (responsableId !== undefined && responsableId !== null) {
        const responsable = await validarResponsable(responsableId);
        if (!responsable) {
          return res.status(400).json({ error: 'El responsable indicado no existe.' });
        }
      }

      const existente = await pool.query(
        'SELECT id FROM proyectos WHERE LOWER(BTRIM(nombre)) = LOWER(BTRIM($1)) LIMIT 1',
        [nombre.trim()]
      );
      if (existente.rowCount) {
        return res.status(409).json({ error: 'Ya existe una obra con ese nombre.' });
      }

      const resultado = await pool.query(
        `
          INSERT INTO proyectos (nombre, activo, responsable_id)
          VALUES ($1, $2, $3)
          RETURNING id, nombre, activo, creado_en, responsable_id
        `,
        [nombre.trim(), activo, responsableId ? Number(responsableId) : null]
      );

      res.status(201).json({ obra: resultado.rows[0] });
    } catch (error) {
      console.error('Error creando obra:', error);
      res.status(500).json({ error: 'No se pudo registrar la obra.' });
    }
  }

  router.post('/crear', validarCuerpo, crearObra);
  router.post('/', validarCuerpo, crearObra);

  router.put('/:id', validarId, validarCuerpo, async (req, res) => {
    const body = req.body;
    const nombre = body.nombre;
    const activo = body.activo;
    const responsableId = body.responsable_id;

    if (typeof nombre !== 'string' || !nombre.trim()) {
      return res.status(400).json({ error: 'nombre es obligatorio.' });
    }
    if (activo !== undefined && typeof activo !== 'boolean') {
      return res.status(400).json({ error: 'activo debe ser verdadero o falso.' });
    }
    if (!esIdOpcionalValido(responsableId)) {
      return res.status(400).json({ error: 'responsable_id no es válido.' });
    }

    try {
      if (responsableId !== undefined && responsableId !== null) {
        const responsable = await validarResponsable(responsableId);
        if (!responsable) {
          return res.status(400).json({ error: 'El responsable indicado no existe.' });
        }
      }

      const existente = await pool.query(
        `
          SELECT id
          FROM proyectos
          WHERE LOWER(BTRIM(nombre)) = LOWER(BTRIM($1))
            AND id <> $2
          LIMIT 1
        `,
        [nombre.trim(), req.obraId]
      );
      if (existente.rowCount) {
        return res.status(409).json({ error: 'Ya existe una obra con ese nombre.' });
      }

      const resultado = await pool.query(
        `
          UPDATE proyectos
          SET
            nombre = $1,
            activo = COALESCE($2, activo),
            responsable_id = CASE
              WHEN $5 THEN $3
              ELSE responsable_id
            END
          WHERE id = $4
          RETURNING id, nombre, activo, creado_en, responsable_id
        `,
        [
          nombre.trim(),
          activo,
          responsableId === undefined ? null : (responsableId ? Number(responsableId) : null),
          req.obraId,
          responsableId !== undefined,
        ]
      );

      if (!resultado.rowCount) {
        return res.status(404).json({ error: 'No se encontró la obra indicada.' });
      }

      res.json({ obra: resultado.rows[0] });
    } catch (error) {
      console.error('Error actualizando obra:', error);
      res.status(500).json({ error: 'No se pudo actualizar la obra.' });
    }
  });

  router.patch('/:id/estado', validarId, validarCuerpo, async (req, res) => {
    if (typeof req.body.activo !== 'boolean') {
      return res.status(400).json({ error: 'activo debe ser verdadero o falso.' });
    }

    try {
      const resultado = await pool.query(
        `
          UPDATE proyectos
          SET activo = $1
          WHERE id = $2
          RETURNING id, nombre, activo, creado_en, responsable_id
        `,
        [req.body.activo, req.obraId]
      );

      if (!resultado.rowCount) {
        return res.status(404).json({ error: 'No se encontró la obra indicada.' });
      }

      res.json({ obra: resultado.rows[0] });
    } catch (error) {
      console.error('Error cambiando el estado de la obra:', error);
      res.status(500).json({ error: 'No se pudo cambiar el estado de la obra.' });
    }
  });

  router.delete('/:id', validarId, async (req, res) => {
    try {
      const resultado = await pool.query(
        'DELETE FROM proyectos WHERE id = $1 RETURNING id, nombre, activo, creado_en, responsable_id',
        [req.obraId]
      );

      if (!resultado.rowCount) {
        return res.status(404).json({ error: 'No se encontró la obra indicada.' });
      }

      res.json({ mensaje: 'Obra eliminada correctamente.', obra: resultado.rows[0] });
    } catch (error) {
      if (error.code === '23503') {
        return res.status(409).json({
          error: 'No se puede eliminar la obra porque tiene herramientas o responsables asociados.',
        });
      }

      console.error('Error eliminando obra:', error);
      res.status(500).json({ error: 'No se pudo eliminar la obra.' });
    }
  });

  return router;
};
