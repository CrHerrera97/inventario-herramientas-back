const express = require('express');

const tiposValidos = ['prestamo', 'devolucion', 'traslado', 'mantenimiento', 'cambio_estado'];
const camposId = [
  'herramienta_id',
  'proyecto_origen_id',
  'proyecto_destino_id',
  'responsable_origen_id',
  'responsable_destino_id',
];

function esIdValido(valor) {
  if (typeof valor === 'number') {
    return Number.isSafeInteger(valor) && valor > 0;
  }

  return typeof valor === 'string' && /^[1-9]\d*$/.test(valor);
}

function esFechaValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return false;
  }

  const fecha = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
}

module.exports = (pool) => {
  const router = express.Router();

  router.get('/', async (req, res) => {
    const { q = '', tipo = '', desde = '', hasta = '' } = req.query;

    if (
      typeof q !== 'string'
      || typeof tipo !== 'string'
      || (tipo !== '' && !tiposValidos.includes(tipo))
      || (desde !== '' && !esFechaValida(desde))
      || (hasta !== '' && !esFechaValida(hasta))
      || (desde !== '' && hasta !== '' && desde > hasta)
    ) {
      return res.status(400).json({ error: 'Los filtros del historial no son válidos.' });
    }

    try {
      const resultado = await pool.query(
        `
          SELECT
            m.id,
            CASE m.tipo
              WHEN 'prestamo' THEN 'Préstamo'
              WHEN 'devolucion' THEN 'Devolución'
              WHEN 'traslado' THEN 'Traslado'
              WHEN 'mantenimiento' THEN 'Mantenimiento'
              WHEN 'cambio_estado' THEN 'Cambio de estado'
            END AS type,
            m.ocurrido_en AS date,
            h.id AS "toolId",
            h.nombre AS tool,
            h.codigo_inventario AS code,
            COALESCE(po.nombre, 'Bodega principal') AS origin,
            COALESCE(pd.nombre, 'Bodega principal') AS destination,
            COALESCE(ro.nombre_completo, 'Sin responsable') AS "deliveredBy",
            COALESCE(rd.nombre_completo, 'Sin responsable') AS "receivedBy",
            m.notas AS notes
          FROM movimientos m
          JOIN herramientas h ON h.id = m.herramienta_id
          LEFT JOIN proyectos po ON po.id = m.proyecto_origen_id
          LEFT JOIN proyectos pd ON pd.id = m.proyecto_destino_id
          LEFT JOIN responsables ro ON ro.id = m.responsable_origen_id
          LEFT JOIN responsables rd ON rd.id = m.responsable_destino_id
          WHERE (
            $1 = ''
            OR h.nombre ILIKE '%' || $1 || '%'
            OR h.codigo_inventario ILIKE '%' || $1 || '%'
            OR COALESCE(po.nombre, 'Bodega principal') ILIKE '%' || $1 || '%'
            OR COALESCE(pd.nombre, 'Bodega principal') ILIKE '%' || $1 || '%'
            OR COALESCE(ro.nombre_completo, 'Sin responsable') ILIKE '%' || $1 || '%'
            OR COALESCE(rd.nombre_completo, 'Sin responsable') ILIKE '%' || $1 || '%'
          )
            AND ($2 = '' OR m.tipo = $2)
            AND ($3 = '' OR m.ocurrido_en >= $3::date)
            AND ($4 = '' OR m.ocurrido_en < ($4::date + INTERVAL '1 day'))
          ORDER BY m.ocurrido_en DESC, m.id DESC
        `,
        [q.trim(), tipo, desde, hasta]
      );

      res.json({ movements: resultado.rows });
    } catch (error) {
      console.error('Error consultando el historial de movimientos:', error);
      res.status(500).json({ error: 'No se pudo cargar el historial de movimientos.' });
    }
  });

  router.post('/', async (req, res) => {
    const body = req.body;

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON.' });
    }

    if (!esIdValido(body.herramienta_id) || !tiposValidos.includes(body.tipo)) {
      return res.status(400).json({
        error: 'herramienta_id y tipo son obligatorios y deben ser válidos.',
      });
    }

    if (
      camposId.slice(1).some((campo) => (
        body[campo] !== undefined
        && body[campo] !== null
        && !esIdValido(body[campo])
      ))
      || (body.notas !== undefined && body.notas !== null && typeof body.notas !== 'string')
    ) {
      return res.status(400).json({
        error: 'Los identificadores y las notas del movimiento no tienen un formato válido.',
      });
    }

    try {
      const resultado = await pool.query(
        `
          INSERT INTO movimientos (
            herramienta_id,
            tipo,
            proyecto_origen_id,
            proyecto_destino_id,
            responsable_origen_id,
            responsable_destino_id,
            notas
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING *
        `,
        [
          body.herramienta_id,
          body.tipo,
          body.proyecto_origen_id || null,
          body.proyecto_destino_id || null,
          body.responsable_origen_id || null,
          body.responsable_destino_id || null,
          typeof body.notas === 'string' ? body.notas.trim() || null : null,
        ]
      );

      res.status(201).json({ movement: resultado.rows[0] });
    } catch (error) {
      if (error.code === '23503') {
        return res.status(400).json({
          error: 'La herramienta, obra o responsable indicado no existe.',
        });
      }

      if (error.code === '22003') {
        return res.status(400).json({ error: 'Alguno de los identificadores excede el valor permitido.' });
      }

      console.error('Error registrando un movimiento:', error);
      res.status(500).json({ error: 'No se pudo registrar el movimiento.' });
    }
  });

  return router;
};
