const express = require('express');
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const multer = require('multer');

const estadosValidos = ['disponible', 'asignada', 'mantenimiento', 'retirada'];
const directorioFotos = path.join(__dirname, '..', 'uploads', 'herramientas');
const extensionesImagen = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const almacenamientoFotos = multer.diskStorage({
  destination(req, file, callback) {
    fs.mkdir(directorioFotos, { recursive: true }, (error) => {
      if (error) {
        return callback(error);
      }

      callback(null, directorioFotos);
    });
  },
  filename(req, file, callback) {
    const extension = extensionesImagen[file.mimetype];
    callback(null, `${randomBytes(16).toString('hex')}${extension}`);
  },
});

const subirFotos = multer({
  storage: almacenamientoFotos,
  limits: { fileSize: 5 * 1024 * 1024, files: 10 },
  fileFilter(req, file, callback) {
    if (!extensionesImagen[file.mimetype]) {
      return callback(new Error('Solo se permiten imágenes JPEG, PNG, WebP o GIF.'));
    }

    callback(null, true);
  },
});

function esIdOpcionalValido(valor) {
  if (valor === undefined || valor === null) {
    return true;
  }

  if (typeof valor === 'number') {
    return Number.isSafeInteger(valor) && valor > 0;
  }

  return typeof valor === 'string' && /^[1-9]\d*$/.test(valor);
}

function esFechaValida(valor) {
  if (valor === undefined || valor === null) {
    return true;
  }

  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return false;
  }

  const fecha = new Date(`${valor}T00:00:00.000Z`);
  return !Number.isNaN(fecha.getTime()) && fecha.toISOString().slice(0, 10) === valor;
}

function fotoParaCliente(req, foto) {
  return {
    id: foto.id,
    url: `${req.protocol}://${req.get('host')}/uploads/herramientas/${foto.archivo}`,
    kind: foto.tipo,
    description: foto.descripcion,
  };
}

function manejarSubida(middleware) {
  return (req, res, next) => {
    middleware(req, res, (error) => {
      if (error) {
        return res.status(400).json({ error: error.message });
      }

      next();
    });
  };
}

async function eliminarArchivos(archivos) {
  const fallidos = [];

  for (const archivo of archivos) {
    try {
      await fs.promises.unlink(path.join(directorioFotos, path.basename(archivo)));
    } catch (error) {
      if (error.code !== 'ENOENT') {
        console.error(`No se pudo eliminar el archivo de imagen ${archivo}:`, error);
        fallidos.push(archivo);
      }
    }
  }

  return fallidos;
}

function validarIdFoto(req, res, next) {
  if (!esIdOpcionalValido(req.params.fotoId)) {
    return res.status(400).json({ error: 'El ID de la foto no es válido.' });
  }

  next();
}

module.exports = (pool) => {
  const router = express.Router();

  async function validarHerramienta(req, res, next) {
    const { id } = req.params;

    if (!esIdOpcionalValido(id)) {
      return res.status(400).json({ error: 'El ID de la herramienta no es válido.' });
    }

    try {
      const resultado = await pool.query('SELECT id FROM herramientas WHERE id = $1', [id]);
      if (resultado.rowCount === 0) {
        return res.status(404).json({ error: 'No se encontró la herramienta indicada.' });
      }

      next();
    } catch (error) {
      console.error('Error validando la herramienta:', error);
      res.status(500).json({ error: 'No se pudo validar la herramienta.' });
    }
  }

  router.delete('/:id/borrar', async (req, res) => {
    const { id } = req.params;

    if (!esIdOpcionalValido(id)) {
      return res.status(400).json({ error: 'El ID de la herramienta no es válido.' });
    }

    try {
      const fotos = await pool.query(
        'SELECT archivo FROM fotos_herramientas WHERE herramienta_id = $1',
        [id]
      );
      const resultado = await pool.query(
        'DELETE FROM herramientas WHERE id = $1 RETURNING *',
        [id]
      );

      if (resultado.rowCount === 0) {
        return res.status(404).json({ error: 'No se encontró la herramienta indicada.' });
      }

      const archivosNoEliminados = await eliminarArchivos(fotos.rows.map((foto) => foto.archivo));
      res.json({
        mensaje: 'Herramienta borrada correctamente.',
        herramienta: resultado.rows[0],
        ...(archivosNoEliminados.length > 0
          ? { advertencia: 'Algunos archivos de fotos no se pudieron eliminar del servidor.' }
          : {}),
      });
    } catch (error) {
      if (error.code === '23503') {
        return res.status(409).json({
          error: 'No se puede borrar la herramienta porque tiene movimientos registrados.',
        });
      }

      if (error.code === '22003') {
        return res.status(400).json({ error: 'El ID excede el valor permitido.' });
      }

      console.error('Error borrando herramienta:', error);
      res.status(500).json({ error: 'No se pudo borrar la herramienta.' });
    }
  });

  router.post('/crear', async (req, res) => {
    const body = req.body;

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON.' });
    }

    const {
      codigo_inventario,
      nombre,
      categoria_id,
      marca,
      modelo,
      numero_serie,
      fecha_adquisicion,
      estado = 'disponible',
      proyecto_actual_id,
      responsable_actual_id,
      notas,
    } = body;

    if (
      typeof codigo_inventario !== 'string'
      || codigo_inventario.trim() === ''
      || typeof nombre !== 'string'
      || nombre.trim() === ''
    ) {
      return res.status(400).json({
        error: 'codigo_inventario y nombre son obligatorios y deben ser texto.',
      });
    }

    const textosOpcionales = [marca, modelo, numero_serie, notas];
    if (textosOpcionales.some((valor) => valor !== undefined && valor !== null && typeof valor !== 'string')) {
      return res.status(400).json({
        error: 'marca, modelo, numero_serie y notas deben ser texto o null.',
      });
    }

    if (
      !estadosValidos.includes(estado)
      || !esIdOpcionalValido(categoria_id)
      || !esIdOpcionalValido(proyecto_actual_id)
      || !esIdOpcionalValido(responsable_actual_id)
      || !esFechaValida(fecha_adquisicion)
    ) {
      return res.status(400).json({
        error: 'El estado, la fecha de adquisición o alguno de los identificadores no es válido.',
      });
    }

    try {
      const resultado = await pool.query(
        `
          INSERT INTO herramientas (
            codigo_inventario,
            nombre,
            categoria_id,
            marca,
            modelo,
            numero_serie,
            fecha_adquisicion,
            estado,
            proyecto_actual_id,
            responsable_actual_id,
            notas
          )
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
          RETURNING *
        `,
        [
          codigo_inventario.trim(),
          nombre.trim(),
          categoria_id || null,
          marca ? marca.trim() || null : null,
          modelo ? modelo.trim() || null : null,
          numero_serie ? numero_serie.trim() || null : null,
          fecha_adquisicion || null,
          estado,
          proyecto_actual_id || null,
          responsable_actual_id || null,
          notas ? notas.trim() || null : null,
        ]
      );

      res.status(201).json(resultado.rows[0]);
    } catch (error) {
      if (error.code === '23505') {
        return res.status(409).json({ error: 'Ya existe una herramienta con ese código de inventario.' });
      }

      if (error.code === '23503') {
        return res.status(400).json({ error: 'La categoría, proyecto o responsable indicado no existe.' });
      }

      if (error.code === '22003') {
        return res.status(400).json({ error: 'Alguno de los identificadores excede el valor permitido.' });
      }

      console.error('Error creando herramienta:', error);
      res.status(500).json({ error: 'No se pudo crear la herramienta.' });
    }
  });

  router.put('/:id/hoja-vida', async (req, res) => {
    const { id } = req.params;
    const body = req.body;

    if (!esIdOpcionalValido(id)) {
      return res.status(400).json({ error: 'El ID de la herramienta no es válido.' });
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'El cuerpo de la solicitud debe ser un objeto JSON.' });
    }

    const { marca, modelo, numero_serie, fecha_adquisicion } = body;
    if (
      typeof marca !== 'string'
      || marca.trim() === ''
      || typeof modelo !== 'string'
      || modelo.trim() === ''
      || typeof numero_serie !== 'string'
      || numero_serie.trim() === ''
      || typeof fecha_adquisicion !== 'string'
      || !esFechaValida(fecha_adquisicion)
    ) {
      return res.status(400).json({
        error: 'marca, modelo, numero_serie y fecha_adquisicion válida son obligatorios.',
      });
    }

    try {
      const resultado = await pool.query(
        `
          UPDATE herramientas
          SET marca = $1,
              modelo = $2,
              numero_serie = $3,
              fecha_adquisicion = $4,
              actualizado_en = now()
          WHERE id = $5
          RETURNING
            id,
            codigo_inventario,
            nombre,
            marca,
            modelo,
            numero_serie,
            fecha_adquisicion
        `,
        [
          marca.trim(),
          modelo.trim(),
          numero_serie.trim(),
          fecha_adquisicion,
          id,
        ]
      );

      if (resultado.rowCount === 0) {
        return res.status(404).json({ error: 'No se encontró la herramienta indicada.' });
      }

      res.json({
        ...resultado.rows[0],
        tiene_hoja_vida: true,
      });
    } catch (error) {
      if (error.code === '22003') {
        return res.status(400).json({ error: 'El ID excede el valor permitido.' });
      }

      console.error('Error guardando la hoja de vida de la herramienta:', error);
      res.status(500).json({ error: 'No se pudo guardar la hoja de vida.' });
    }
  });

  router.get('/resumen', async (req, res) => {
    const { q = '', categoria = '' } = req.query;

    if (typeof q !== 'string' || typeof categoria !== 'string') {
      return res.status(400).json({
        error: 'Los parámetros q y categoria deben ser texto.',
      });
    }

    try {
      const resultado = await pool.query(
        `
          SELECT
            c.id AS categoria_id,
            h.nombre AS herramienta,
            c.nombre AS categoria,
            COUNT(*)::int AS "totalEmpresa",
            COUNT(*) FILTER (WHERE h.proyecto_actual_id IS NULL)::int AS "enBodega",
            COUNT(*) FILTER (WHERE h.proyecto_actual_id IS NOT NULL)::int AS "enObras"
          FROM herramientas h
          LEFT JOIN categorias c ON c.id = h.categoria_id
          WHERE h.estado = 'disponible'
            AND h.nombre ILIKE '%' || $1 || '%'
            AND ($2 = '' OR c.nombre = $2)
          GROUP BY c.id, h.nombre, c.nombre
          ORDER BY h.nombre
        `,
        [q.trim(), categoria.trim()]
      );

      res.json({
        totalTipos: resultado.rows.length,
        herramientas: resultado.rows,
      });
    } catch (error) {
      console.error('Error consultando el resumen de herramientas:', error);
      res.status(500).json({ error: 'No se pudo cargar el resumen de herramientas.' });
    }
  });

  router.get('/unidades', async (req, res) => {
    const { nombre, categoria = '' } = req.query;

    if (typeof nombre !== 'string' || nombre.trim() === '' || typeof categoria !== 'string') {
      return res.status(400).json({
        error: 'El parámetro nombre es obligatorio y categoria debe ser texto.',
      });
    }

    try {
      const resultado = await pool.query(
        `
          SELECT
            h.id,
            h.codigo_inventario AS codigo,
            h.marca,
            h.modelo,
            h.numero_serie AS serial,
            h.fecha_adquisicion,
            (
              NULLIF(BTRIM(h.marca), '') IS NOT NULL
              AND NULLIF(BTRIM(h.modelo), '') IS NOT NULL
              AND NULLIF(BTRIM(h.numero_serie), '') IS NOT NULL
              AND h.fecha_adquisicion IS NOT NULL
            ) AS tiene_hoja_vida,
            COALESCE(p.nombre, 'Bodega principal') AS ubicacion_actual,
            CASE h.estado
              WHEN 'disponible' THEN 'Disponible'
              WHEN 'asignada' THEN 'En uso'
              WHEN 'mantenimiento' THEN 'Mantenimiento'
              WHEN 'retirada' THEN 'Retirada'
            END AS estado
          FROM herramientas h
          LEFT JOIN categorias c ON c.id = h.categoria_id
          LEFT JOIN proyectos p ON p.id = h.proyecto_actual_id
          WHERE h.nombre = $1
            AND ($2 = '' OR c.nombre = $2)
            AND h.estado = 'disponible'
          ORDER BY h.codigo_inventario
        `,
        [nombre.trim(), categoria.trim()]
      );

      res.json({
        herramienta: nombre.trim(),
        categoria: categoria.trim() || null,
        totalUnidades: resultado.rows.length,
        unidades: resultado.rows,
      });
    } catch (error) {
      console.error('Error consultando unidades de herramienta:', error);
      res.status(500).json({ error: 'No se pudieron cargar las unidades de la herramienta.' });
    }
  });

  router.get('/buscar', async (req, res) => {
    const termino = req.query.q ?? req.query.term ?? req.query.buscar ?? req.query.nombre ?? '';
    const categoria = req.query.categoria ?? '';

    if (typeof termino !== 'string' || typeof categoria !== 'string') {
      return res.status(400).json({
        error: 'Los parámetros de búsqueda deben ser texto.',
      });
    }

    try {
      const resultado = await pool.query(
        `
          SELECT
            h.id,
            h.codigo_inventario AS codigo,
            h.nombre,
            h.marca,
            h.modelo,
            h.numero_serie AS serial,
            h.estado,
            c.nombre AS categoria,
            COALESCE(p.nombre, 'Bodega principal') AS ubicacion
          FROM herramientas h
          LEFT JOIN categorias c ON c.id = h.categoria_id
          LEFT JOIN proyectos p ON p.id = h.proyecto_actual_id
          WHERE h.estado = 'disponible'
            AND (
              $1 = ''
              OR h.nombre ILIKE '%' || $1 || '%'
              OR h.codigo_inventario ILIKE '%' || $1 || '%'
              OR COALESCE(h.marca, '') ILIKE '%' || $1 || '%'
              OR COALESCE(h.modelo, '') ILIKE '%' || $1 || '%'
              OR COALESCE(h.numero_serie, '') ILIKE '%' || $1 || '%'
              OR COALESCE(c.nombre, '') ILIKE '%' || $1 || '%'
            )
            AND ($2 = '' OR c.nombre = $2)
          ORDER BY h.nombre, h.codigo_inventario
        `,
        [termino.trim(), categoria.trim()]
      );

      res.json({
        total: resultado.rowCount,
        herramientas: resultado.rows,
      });
    } catch (error) {
      console.error('Error buscando herramientas disponibles:', error);
      res.status(500).json({ error: 'No se pudieron buscar las herramientas disponibles.' });
    }
  });

  router.get('/disponibles', async (req, res) => {
    try {
      const resultado = await pool.query(
        `
          SELECT
            h.id,
            h.codigo_inventario AS codigo,
            h.nombre,
            h.marca,
            h.modelo,
            h.numero_serie AS serial,
            h.estado,
            c.nombre AS categoria,
            COALESCE(p.nombre, 'Bodega principal') AS ubicacion
          FROM herramientas h
          LEFT JOIN categorias c ON c.id = h.categoria_id
          LEFT JOIN proyectos p ON p.id = h.proyecto_actual_id
          WHERE h.estado = 'disponible'
          ORDER BY h.nombre, h.codigo_inventario
        `
      );

      res.json({
        total: resultado.rowCount,
        herramientas: resultado.rows,
      });
    } catch (error) {
      console.error('Error consultando herramientas disponibles:', error);
      res.status(500).json({ error: 'No se pudieron cargar las herramientas disponibles.' });
    }
  });

  router.get('/:id/movimientos', validarHerramienta, async (req, res) => {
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
            COALESCE(po.nombre, 'Bodega principal') AS origin,
            COALESCE(pd.nombre, 'Bodega principal') AS destination,
            COALESCE(ro.nombre_completo, 'Sin responsable') AS "deliveredBy",
            COALESCE(rd.nombre_completo, 'Sin responsable') AS "receivedBy",
            m.notas AS notes
          FROM movimientos m
          LEFT JOIN proyectos po ON po.id = m.proyecto_origen_id
          LEFT JOIN proyectos pd ON pd.id = m.proyecto_destino_id
          LEFT JOIN responsables ro ON ro.id = m.responsable_origen_id
          LEFT JOIN responsables rd ON rd.id = m.responsable_destino_id
          WHERE m.herramienta_id = $1
          ORDER BY m.ocurrido_en DESC, m.id DESC
        `,
        [req.params.id]
      );

      res.json({ movements: resultado.rows });
    } catch (error) {
      console.error('Error consultando movimientos de la herramienta:', error);
      res.status(500).json({ error: 'No se pudieron cargar los movimientos.' });
    }
  });

  router.get('/:id/fotos', validarHerramienta, async (req, res) => {
    try {
      const resultado = await pool.query(
        `
          SELECT id, archivo, tipo, descripcion
          FROM fotos_herramientas
          WHERE herramienta_id = $1
          ORDER BY creado_en DESC, id DESC
        `,
        [req.params.id]
      );

      res.json({ photos: resultado.rows.map((foto) => fotoParaCliente(req, foto)) });
    } catch (error) {
      console.error('Error consultando fotos de la herramienta:', error);
      res.status(500).json({ error: 'No se pudieron cargar las fotos.' });
    }
  });

  router.post(
    '/:id/fotos',
    validarHerramienta,
    manejarSubida(subirFotos.array('photos', 10)),
    async (req, res) => {
      const archivos = (req.files || []).map((file) => file.filename);
      const kind = req.body.kind === undefined ? 'General' : req.body.kind;
      const description = req.body.description === undefined ? '' : req.body.description;

      if (archivos.length === 0) {
        return res.status(400).json({ error: 'Adjunta al menos una imagen en el campo photos.' });
      }

      if (
        typeof kind !== 'string'
        || kind.trim() === ''
        || kind.length > 50
        || typeof description !== 'string'
        || description.length > 1000
      ) {
        await eliminarArchivos(archivos);
        return res.status(400).json({
          error: 'kind debe ser texto de hasta 50 caracteres y description texto de hasta 1000 caracteres.',
        });
      }

      let client;
      try {
        client = await pool.connect();
        await client.query('BEGIN');

        const fotos = [];
        for (const file of req.files) {
          const resultado = await client.query(
            `
              INSERT INTO fotos_herramientas (herramienta_id, archivo, tipo, descripcion)
              VALUES ($1, $2, $3, $4)
              RETURNING id, archivo, tipo, descripcion
            `,
            [req.params.id, file.filename, kind.trim(), description.trim()]
          );
          fotos.push(fotoParaCliente(req, resultado.rows[0]));
        }

        await client.query('COMMIT');
        res.status(201).json({ photos: fotos });
      } catch (error) {
        if (client) {
          try {
            await client.query('ROLLBACK');
          } catch (rollbackError) {
            console.error('Error revirtiendo la carga de fotos:', rollbackError);
          }
        }
        await eliminarArchivos(archivos);

        if (error.code === '23503') {
          return res.status(404).json({ error: 'No se encontró la herramienta indicada.' });
        }

        console.error('Error guardando fotos de la herramienta:', error);
        res.status(500).json({ error: 'No se pudieron guardar las fotos.' });
      } finally {
        if (client) {
          client.release();
        }
      }
    }
  );

  router.put(
    '/:id/fotos/:fotoId',
    validarHerramienta,
    validarIdFoto,
    manejarSubida(subirFotos.single('photo')),
    async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: 'Adjunta la imagen de reemplazo en el campo photo.' });
      }

      const kind = req.body.kind;
      const description = req.body.description;
      if (
        (kind !== undefined && (typeof kind !== 'string' || kind.trim() === '' || kind.length > 50))
        || (description !== undefined && (typeof description !== 'string' || description.length > 1000))
      ) {
        await eliminarArchivos([req.file.filename]);
        return res.status(400).json({ error: 'kind o description no tienen un formato válido.' });
      }

      try {
        const existente = await pool.query(
          `
            SELECT id, archivo, tipo, descripcion
            FROM fotos_herramientas
            WHERE id = $1 AND herramienta_id = $2
          `,
          [req.params.fotoId, req.params.id]
        );

        if (existente.rowCount === 0) {
          await eliminarArchivos([req.file.filename]);
          return res.status(404).json({ error: 'No se encontró la foto indicada para esta herramienta.' });
        }

        const fotoAnterior = existente.rows[0];
        const resultado = await pool.query(
          `
            UPDATE fotos_herramientas
            SET archivo = $1,
                tipo = $2,
                descripcion = $3
            WHERE id = $4 AND herramienta_id = $5
            RETURNING id, archivo, tipo, descripcion
          `,
          [
            req.file.filename,
            kind === undefined ? fotoAnterior.tipo : kind.trim(),
            description === undefined ? fotoAnterior.descripcion : description.trim(),
            req.params.fotoId,
            req.params.id,
          ]
        );

        try {
          await fs.promises.unlink(path.join(directorioFotos, path.basename(fotoAnterior.archivo)));
        } catch (error) {
          if (error.code !== 'ENOENT') {
            console.error('La foto fue reemplazada, pero no se pudo eliminar el archivo anterior:', error);
            return res.status(500).json({
              error: 'La foto se reemplazó, pero no se pudo eliminar el archivo anterior.',
            });
          }
        }

        res.json({ photo: fotoParaCliente(req, resultado.rows[0]) });
      } catch (error) {
        await eliminarArchivos([req.file.filename]);
        console.error('Error reemplazando foto de la herramienta:', error);
        res.status(500).json({ error: 'No se pudo reemplazar la foto.' });
      }
    }
  );

  router.delete('/:id/fotos/:fotoId', validarHerramienta, validarIdFoto, async (req, res) => {
    try {
      const resultado = await pool.query(
        `
          DELETE FROM fotos_herramientas
          WHERE id = $1 AND herramienta_id = $2
          RETURNING archivo
        `,
        [req.params.fotoId, req.params.id]
      );

      if (resultado.rowCount === 0) {
        return res.status(404).json({ error: 'No se encontró la foto indicada para esta herramienta.' });
      }

      try {
        await fs.promises.unlink(path.join(directorioFotos, path.basename(resultado.rows[0].archivo)));
      } catch (error) {
        if (error.code !== 'ENOENT') {
          console.error('Se eliminó el registro de la foto, pero no el archivo local:', error);
          return res.status(500).json({
            error: 'Se eliminó el registro de la foto, pero no se pudo eliminar el archivo local.',
          });
        }
      }

      res.json({ mensaje: 'Foto eliminada correctamente.' });
    } catch (error) {
      console.error('Error eliminando foto de la herramienta:', error);
      res.status(500).json({ error: 'No se pudo eliminar la foto.' });
    }
  });

  router.get('/:id', async (req, res) => {
    const { id } = req.params;

    if (!esIdOpcionalValido(id)) {
      return res.status(400).json({ error: 'El ID de la herramienta no es válido.' });
    }

    try {
      const resultado = await pool.query(
        `
          SELECT
            h.id,
            h.codigo_inventario,
            h.nombre,
            h.marca,
            h.modelo,
            h.numero_serie AS serial,
            h.fecha_adquisicion,
            h.estado,
            c.nombre AS categoria,
            COALESCE(p.nombre, 'Bodega principal') AS ubicacion
          FROM herramientas h
          LEFT JOIN categorias c ON c.id = h.categoria_id
          LEFT JOIN proyectos p ON p.id = h.proyecto_actual_id
          WHERE h.id = $1
        `,
        [id]
      );

      if (resultado.rowCount === 0) {
        return res.status(404).json({ error: 'No se encontró la herramienta indicada.' });
      }

      const fotos = await pool.query(
        `
          SELECT id, archivo, tipo, descripcion
          FROM fotos_herramientas
          WHERE herramienta_id = $1
          ORDER BY creado_en DESC, id DESC
        `,
        [id]
      );
      const unidad = resultado.rows[0];

      res.json({
        ...unidad,
        code: unidad.codigo_inventario,
        name: unidad.nombre,
        brand: unidad.marca,
        model: unidad.modelo,
        acquired: unidad.fecha_adquisicion,
        category: unidad.categoria,
        location: unidad.ubicacion,
        state: unidad.estado,
        photos: fotos.rows.map((foto) => fotoParaCliente(req, foto)),
      });
    } catch (error) {
      if (error.code === '22003') {
        return res.status(400).json({ error: 'El ID excede el valor permitido.' });
      }

      console.error('Error consultando el detalle de la herramienta:', error);
      res.status(500).json({ error: 'No se pudo cargar el detalle de la herramienta.' });
    }
  });

  router.get('/', async (req, res) => {
    try {
      const resultado = await pool.query(`
        SELECT
          h.id,
          h.codigo_inventario,
          h.nombre,
          h.marca,
          h.modelo,
          h.numero_serie AS serial,
          h.fecha_adquisicion,
          h.estado,
          c.nombre AS categoria,
          COALESCE(p.nombre, 'Bodega principal') AS ubicacion
        FROM herramientas h
        LEFT JOIN categorias c ON c.id = h.categoria_id
        LEFT JOIN proyectos p ON p.id = h.proyecto_actual_id
        ORDER BY h.id
      `);

      res.json(resultado.rows);
    } catch (error) {
      console.error('Error consultando herramientas:', error);
      res.status(500).json({ error: 'No se pudieron cargar las herramientas.' });
    }
  });

  return router;
};
