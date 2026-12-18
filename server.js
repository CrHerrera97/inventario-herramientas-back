require('dotenv').config();

const express = require('express');
const path = require('path');
const { Pool } = require('pg');
const crearRutasAuth = require('./routes/auth');
const crearMiddlewareAuth = require('./middleware/auth');
const crearRutasHerramientas = require('./routes/herramientas');
const crearRutasResponsables = require('./routes/responsables');
const crearRutasObras = require('./routes/obras');
const crearRutasMovimientos = require('./routes/movimientos');

const app = express();
app.use(express.json());
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

app.get('/api/health/db', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ database: 'connected' });
  } catch (error) {
    console.error('Error conectando con PostgreSQL:', error.message);
    res.status(503).json({ database: 'disconnected' });
  }
});

app.use('/api/auth', crearRutasAuth(pool));
app.use('/api', crearMiddlewareAuth(pool));

app.use('/api/herramientas', crearRutasHerramientas(pool));
app.use('/api/movimientos', crearRutasMovimientos(pool));
app.use('/api/responsables', crearRutasResponsables(pool));
app.use('/api/obras', crearRutasObras(pool));
app.use('/api/proyectos', crearRutasObras(pool));

const port = process.env.PORT || 3000;

app.listen(port, () => {
  console.log(`Servidor escuchando en http://localhost:${port}`);
  pool.query('SELECT 1')
    .then(() => console.log('Conexión a PostgreSQL exitosa'))
    .catch((error) => console.error('Error conectando con PostgreSQL:', error.message));
});