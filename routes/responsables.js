const express = require('express');

module.exports = (pool) => {
  const router = express.Router();

  async function asegurarEsquema() {
    await pool.query(`
      ALTER TABLE responsables
        ADD COLUMN IF NOT EXISTS identificacion text,
        ADD COLUMN IF NOT EXISTS cargo text,
        ADD COLUMN IF NOT EXISTS proyecto_id bigint REFERENCES proyectos(id)
    `);
  }

  router.use(async (req, res, next) => {
    try {
      await asegurarEsquema();
      next();
    } catch (error) {
      console.error('Error preparando la tabla de responsables:', error);
      res.status(500).json({ error: 'No se pudo preparar la tabla de responsables.' });
    }
  });

  function validarTextoOpcional(value, fieldName, res) {
    if (value !== undefined && value !== null && typeof value !== 'string') {
      res.status(400).json({ error: `${fieldName} debe ser texto o null.` });
      return false;
    }
    return true;
  }

  async function resolverProyecto(proyecto, proyectoId) {
    if (proyectoId !== undefined && proyectoId !== null) {
      if (!Number.isSafeInteger(Number(proyectoId)) || Number(proyectoId) <= 0) return undefined;
      const result = await pool.query('SELECT id, nombre FROM proyectos WHERE id = $1', [Number(proyectoId)]);
      return result.rowCount ? result.rows[0] : undefined;
    }

    if (typeof proyecto === 'string' && proyecto.trim() && proyecto !== 'Sin asignar') {
      const result = await pool.query(
        'SELECT id, nombre FROM proyectos WHERE nombre = $1 LIMIT 1',
        [proyecto.trim()]
      );
      if (result.rowCount) return result.rows[0];
    }

    return null;
  }

  router.get('/', async (req, res) => {
    try {
      const result = await pool.query(`
        SELECT
          r.id,
          r.nombre_completo,
          r.identificacion,
          r.cargo,
          r.telefono,
          r.correo,
          r.activo,
          r.proyecto_id,
          p.nombre AS proyecto
        FROM responsables r
        LEFT JOIN proyectos p ON p.id = r.proyecto_id
        ORDER BY r.nombre_completo ASC
      `);
      res.json({ responsables: result.rows });
    } catch (error) {
      console.error('Error consultando responsables:', error);
      res.status(500).json({ error: 'No se pudieron cargar los responsables.' });
    }
  });

  router.post('/crear', async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON.' });
    }

    const nombreCompleto = body.nombre_completo;
    if (typeof nombreCompleto !== 'string' || !nombreCompleto.trim()) {
      return res.status(400).json({ error: 'nombre_completo es obligatorio.' });
    }

    const camposOpcionales = [
      ['identificacion', body.identificacion],
      ['cargo', body.cargo],
      ['telefono', body.telefono],
      ['correo', body.correo],
    ];
    for (const [name, value] of camposOpcionales) {
      if (!validarTextoOpcional(value, name, res)) return;
    }

    try {
      const proyecto = await resolverProyecto(body.proyecto, body.proyecto_id);
      if (body.proyecto_id !== undefined && body.proyecto_id !== null && !proyecto) {
        return res.status(400).json({ error: 'La obra indicada no existe.' });
      }

      const activo = body.activo === undefined ? true : body.activo;
      if (typeof activo !== 'boolean') {
        return res.status(400).json({ error: 'activo debe ser verdadero o falso.' });
      }

      const result = await pool.query(`
        INSERT INTO responsables (
          nombre_completo,
          identificacion,
          cargo,
          telefono,
          correo,
          activo,
          proyecto_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING *
      `, [
        nombreCompleto.trim(),
        body.identificacion?.trim() || null,
        body.cargo?.trim() || null,
        body.telefono?.trim() || null,
        body.correo?.trim() || null,
        activo,
        proyecto?.id || null,
      ]);

      res.status(201).json({ responsable: result.rows[0] });
    } catch (error) {
      console.error('Error creando responsable:', error);
      res.status(500).json({ error: 'No se pudo registrar el responsable.' });
    }
  });

  router.put('/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'El ID del responsable no es válido.' });
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON.' });
    }

    if (typeof body.nombre_completo !== 'string' || !body.nombre_completo.trim()) {
      return res.status(400).json({ error: 'nombre_completo es obligatorio.' });
    }

    const camposOpcionales = [
      ['identificacion', body.identificacion],
      ['cargo', body.cargo],
      ['telefono', body.telefono],
      ['correo', body.correo],
    ];
    for (const [name, value] of camposOpcionales) {
      if (!validarTextoOpcional(value, name, res)) return;
    }

    try {
      const proyecto = await resolverProyecto(body.proyecto, body.proyecto_id);
      if (body.proyecto_id !== undefined && body.proyecto_id !== null && !proyecto) {
        return res.status(400).json({ error: 'La obra indicada no existe.' });
      }

      const activo = body.activo;
      if (activo !== undefined && typeof activo !== 'boolean') {
        return res.status(400).json({ error: 'activo debe ser verdadero o falso.' });
      }

      const result = await pool.query(`
        UPDATE responsables
        SET
          nombre_completo = $1,
          identificacion = $2,
          cargo = $3,
          telefono = $4,
          correo = $5,
          activo = COALESCE($6, activo),
          proyecto_id = $7
        WHERE id = $8
        RETURNING *
      `, [
        body.nombre_completo.trim(),
        body.identificacion?.trim() || null,
        body.cargo?.trim() || null,
        body.telefono?.trim() || null,
        body.correo?.trim() || null,
        activo,
        proyecto?.id || null,
        id,
      ]);

      if (!result.rowCount) {
        return res.status(404).json({ error: 'No se encontró el responsable indicado.' });
      }

      res.json({ responsable: result.rows[0] });
    } catch (error) {
      console.error('Error actualizando responsable:', error);
      res.status(500).json({ error: 'No se pudo actualizar el responsable.' });
    }
  });

  router.patch('/:id/estado', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'El ID del responsable no es válido.' });
    }
    if (typeof req.body?.activo !== 'boolean') {
      return res.status(400).json({ error: 'activo debe ser verdadero o falso.' });
    }

    try {
      const result = await pool.query(
        'UPDATE responsables SET activo = $1 WHERE id = $2 RETURNING *',
        [req.body.activo, id]
      );
      if (!result.rowCount) {
        return res.status(404).json({ error: 'No se encontró el responsable indicado.' });
      }
      res.json({ responsable: result.rows[0] });
    } catch (error) {
      console.error('Error cambiando el estado del responsable:', error);
      res.status(500).json({ error: 'No se pudo cambiar el estado del responsable.' });
    }
  });

  return router;
};
