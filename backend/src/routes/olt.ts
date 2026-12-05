import { authMiddleware } from "../middlewares/auth.middleware";
import { Router } from "express";
import { OltController } from "../controllers/OltController";
import { apiKeyMiddleware } from "../middlewares/apiKey.middleware";

const router = Router();

// Health check manual — usa JWT del browser, NO API Key
router.get("/health-check", authMiddleware, OltController.healthCheck);

// Batch: estado de todas las ONUs — usa JWT
router.get("/all-onu-status", authMiddleware, OltController.getAllOnuStatus);

// Control directo de una ONU por puerto (sin instalación en el CRM) — JWT
router.get("/onu", authMiddleware, OltController.getOnuByPort);
router.post("/onu/toggle", authMiddleware, OltController.toggleOnuByPort);

// Todas las rutas OLT restantes requieren API Key (n8n)
router.use(apiKeyMiddleware);

router.post("/reboot/:installationId", OltController.rebootOnu);
router.post("/service/:installationId", OltController.toggleService);
router.get("/status/:installationId", OltController.getStatus);
router.post("/sync-service-status", OltController.syncServiceStatus);
router.post("/restore-client/:clientId", OltController.restoreClientService);

export default router;
