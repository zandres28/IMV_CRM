import { Router } from "express";
import { AdditionalServiceTypeController } from "../controllers/AdditionalServiceTypeController";

const router = Router();

router.get("/", AdditionalServiceTypeController.getAll);
router.post("/", AdditionalServiceTypeController.create);
router.put("/:id", AdditionalServiceTypeController.update);
router.delete("/:id", AdditionalServiceTypeController.delete);

export default router;
