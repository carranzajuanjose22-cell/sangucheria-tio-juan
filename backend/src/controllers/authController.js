'use strict';

const authService = require('../services/authService');

async function login(req, res) {
  const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password.trim() : '';
  if (!email || !password) {
    return res.status(400).json({ error: 'Falta email o contraseña' });
  }
  try {
    const result = await authService.login(email, password);
    res.json({ success: true, ...result });
  } catch (error) {
    if (error.status && error.status < 500) return res.status(error.status).json({ error: error.message });
    console.error('Error interno al iniciar sesión:', error.code || error.name);
    res.status(500).json({ error: 'Error interno al iniciar sesión' });
  }
}

module.exports = { login };
