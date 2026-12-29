// Routes: maps HTTP verbs and paths to controller functions. Nothing else.
import { Router } from 'express';
import * as healthController from '../controllers/health.controller.js';

const router = Router();

router.get('/', healthController.liveness);
router.get('/db', healthController.database);
router.get('/engine', healthController.engine);

export default router;
