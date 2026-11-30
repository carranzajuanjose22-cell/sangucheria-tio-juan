'use strict';

const express = require('express');
const { createAttendanceService } = require('../services/attendanceService');

function createAttendanceRouter(service, authenticate) {
  const router = express.Router();
  router.use(authenticate);
  const run = handler => async (req, res) => {
    try { res.json(await handler(req)); }
    catch (error) { res.status(error.status || 500).json({ error: error.status ? error.message : 'No se pudo completar la operación de jornada. Reintentá.' }); }
  };
  router.get('/me', run(req => service.me(req.user, req.query.view === 'active')));
  router.post('/start', run(req => service.start(req.user, req.body?.requestId)));
  router.post('/:id/finish', run(req => service.finish(req.user, req.params.id, req.body?.requestId)));
  router.get('/admin', run(req => service.admin(req.user, req.query)));
  router.get('/legacy', run(req => service.legacy(req.user)));
  router.get('/:id/audit', run(req => service.audit(req.user, req.params.id)));
  router.put('/:id', run(req => service.correct(req.user, req.params.id, req.body || {})));
  return router;
}

function createProductionRouter() {
  const { authMiddleware } = require('../middleware/auth');
  const { client } = require('../db');
  return createAttendanceRouter(createAttendanceService(client), authMiddleware);
}

module.exports = { createAttendanceRouter, createProductionRouter };
