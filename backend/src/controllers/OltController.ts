import { Request, Response } from "express";
import { AppDataSource } from "../config/database";
import { Installation } from "../entities/Installation";
import { OltService } from "../services/OltService";
import { syncSuspendedInstallations, restoreServiceForClient } from "../services/OltStatusSyncService";
import { checkOltHealth } from "../services/oltHealthCheck";
import { recordPaymentSuspension, closeOpenSuspensions } from "../services/ServiceSuspensionService";
import { recalculatePendingMonthlyInvoice } from "../utils/billingCalc";

// Helper para buscar instalación por ID o Serial Number
const findInstallation = async (identifier: string) => {
    const installationRepository = AppDataSource.getRepository(Installation);
    
    // 1. Intentar buscar por ID numérico
    if (!isNaN(Number(identifier))) {
        const byId = await installationRepository.findOne({ where: { id: parseInt(identifier) }, relations: ['client'] });
        if (byId) return byId;
    }

    // 2. Intentar buscar por ONU Serial Number
    const bySn = await installationRepository.findOne({ where: { onuSerialNumber: identifier }, relations: ['client'] });
    return bySn;
};

export const OltController = {
    rebootOnu: async (req: Request, res: Response) => {
        try {
            const { installationId } = req.params;
            
            const installation = await findInstallation(installationId);

            if (!installation) {
                return res.status(404).json({ message: "Instalación no encontrada tras buscar por ID y Serial Number" });
            }

            if (!installation.ponId || !installation.onuId) {
                return res.status(400).json({ 
                    message: "La instalación no tiene datos de OLT configurados (ponId, onuId)",
                    data: { ponId: installation.ponId, onuId: installation.onuId }
                });
            }

            const oltService = new OltService();
            await oltService.rebootOnu(installation.ponId, installation.onuId);

            return res.json({ 
                message: "Comando de reinicio enviado exitosamente", 
                details: { ponId: installation.ponId, onuId: installation.onuId, sn: installation.onuSerialNumber }
            });

        } catch (error: any) {
            console.error("Error en OLT Reboot:", error);
            return res.status(500).json({ message: "Error al comunicar con la OLT", error: error.message });
        }
    },

    toggleService: async (req: Request, res: Response) => {
        try {
            const { installationId } = req.params;
            const { action } = req.body; // 'enable' | 'disable' | 'reboot' | 'restart'

            const validActions = ['enable', 'disable', 'reboot', 'restart'];
            if (!action || !validActions.includes(action)) {
                return res.status(400).json({ message: "Acción inválida. Use 'enable', 'disable', 'reboot' o 'restart'" });
            }
            
            const installation = await findInstallation(installationId);

            if (!installation) {
                return res.status(404).json({ message: "Instalación no encontrada tras buscar por ID y Serial Number" });
            }

            if (!installation.ponId || !installation.onuId) {
                return res.status(400).json({ 
                    message: "La instalación no tiene datos de OLT configurados (ponId, onuId)",
                    data: { ponId: installation.ponId, onuId: installation.onuId }
                });
            }

            const oltService = new OltService();
            let messageAction = '';

            if (action === 'enable') {
                const onu = await oltService.getOnuByPonPort(installation.ponId, parseInt(installation.onuId));
                if (onu && onu.ControlFlag === 1) {
                    console.log(`ONU ${installation.ponId}/${installation.onuId} ya activa en OLT (ControlFlag=1). Solo se actualiza BD.`);
                } else {
                    await oltService.activateOnu(installation.ponId, installation.onuId);
                }
                messageAction = 'activado';
                installation.serviceStatus = 'activo';
                installation.suspendedAt = null;
                await AppDataSource.getRepository(Installation).save(installation);
                await closeOpenSuspensions(installation.id);
                if (installation.client) {
                    await recalculatePendingMonthlyInvoice(installation.client.id);
                }
            } else if (action === 'disable') {
                const onu = await oltService.getOnuByPonPort(installation.ponId, parseInt(installation.onuId));
                if (onu && onu.ControlFlag === 0) {
                    console.log(`ONU ${installation.ponId}/${installation.onuId} ya desactivada en OLT (ControlFlag=0). Solo se actualiza BD.`);
                } else {
                    await oltService.deactivateOnu(installation.ponId, installation.onuId);
                }
                messageAction = 'cortado';
                installation.serviceStatus = 'suspendido';
                installation.suspendedAt = new Date();
                await AppDataSource.getRepository(Installation).save(installation);
                await recordPaymentSuspension(installation);
                if (installation.client) {
                    await recalculatePendingMonthlyInvoice(installation.client.id);
                }
            } else if (action === 'reboot' || action === 'restart') {
                await oltService.rebootOnu(installation.ponId, installation.onuId);
                messageAction = 'reiniciado';
            }

            return res.json({ 
                message: `Servicio ${messageAction} exitosamente. Estado actualizado en CRM.`,
                details: { 
                    ponId: installation.ponId, 
                    onuId: installation.onuId, 
                    sn: installation.onuSerialNumber,
                    newStatus: installation.serviceStatus
                },
            });

        } catch (error: any) {
            console.error("Error en OLT Toggle:", error);
            return res.status(500).json({ message: "Error al comunicar con la OLT", error: error.message });
        }
    },

    getStatus: async (req: Request, res: Response) => {
        try {
            const { installationId } = req.params;
            
            const installation = await findInstallation(installationId);

            if (!installation) {
                return res.status(404).json({ message: "Instalación no encontrada tras buscar por ID y Serial Number" });
            }

            const oltService = new OltService();

            if (installation.onuSerialNumber) {
                const onu = await oltService.getOnuBySerial(installation.onuSerialNumber);
                return res.json({ message: "Estado consultado", data: onu });
            }

            if (installation.ponId && installation.onuId) {
                const onu = await oltService.getOnuByPonPort(installation.ponId, parseInt(installation.onuId));
                return res.json({ message: "Estado consultado", data: onu });
            }

            return res.status(400).json({ message: "Faltan datos de OLT (serial o ponId)" });

        } catch (error: any) {
            return res.status(500).json({ message: "Error OLT", error: error.message });
        }
    },

    getOnuRunState: async (req: Request, res: Response) => {
        try {
            const { installationId } = req.params;
            const force = req.query.force === 'true'; // Bypass cache si force=true
            
            const installation = await findInstallation(installationId);

            if (!installation) {
                return res.status(404).json({ message: "Instalación no encontrada" });
            }

            const oltService = new OltService();
            
            // Si force=true, invalidar cache antes de consultar
            if (force) {
                OltService.invalidateOnuListCache();
            }

            let runState: string | null = null;

            if (installation.onuSerialNumber) {
                const result = await oltService.getOnuRunStateBySn(installation.onuSerialNumber);
                runState = result?.state || null;
            } else if (installation.ponId && installation.onuId) {
                runState = await oltService.getOnuRunState(installation.ponId, installation.onuId);
            }

            return res.json({ 
                message: "Estado de ONU obtenido",
                onlineStatus: runState || 'unknown',
                isOnline: runState?.toLowerCase() === 'online'
            });

        } catch (error: any) {
            console.error("Error obteniendo estado de ONU:", error);
            return res.status(500).json({ message: "Error al consultar estado de ONU", error: error.message });
        }
    },

    /**
     * Sincroniza el estado de servicio desde la OLT al CRM: marca como
     * suspendidas las instalaciones activas cuyo ONU está desactivado
     * (ControlFlag=0). POST /api/olt/sync-service-status
     */
    syncServiceStatus: async (_req: Request, res: Response) => {
        try {
            const result = await syncSuspendedInstallations();
            return res.json({
                message: `Sync completado: ${result.suspended} instalación(es) suspendida(s) de ${result.checked} revisadas`,
                ...result
            });
        } catch (error: any) {
            console.error("Error en sync de estado OLT:", error);
            return res.status(500).json({ message: "Error sincronizando estado OLT", error: error.message });
        }
    },

    /**
     * Reactiva en la OLT y en el CRM todas las instalaciones suspendidas de
     * un cliente (tras registrar un pago). POST /api/olt/restore-client/:clientId
     */
    restoreClientService: async (req: Request, res: Response) => {
        try {
            const { clientId } = req.params;
            if (!clientId || isNaN(Number(clientId))) {
                return res.status(400).json({ message: "clientId inválido" });
            }

            const result = await restoreServiceForClient(parseInt(clientId, 10));
            return res.json({
                message: `Instalaciones reactivadas: ${result.reactivated}`,
                ...result
            });
        } catch (error: any) {
            console.error("Error reactivando servicio de cliente:", error);
            return res.status(500).json({ message: "Error reactivando servicio", error: error.message });
        }
    },

    healthCheck: async (req: Request, res: Response) => {
        try {
            const result = await checkOltHealth();
            return res.json({
                status: result.status,
                details: result.details,
                host: process.env.OLT_HOST || "192.168.1.94",
                port: process.env.OLT_WEB_PORT || "8080",
                timestamp: new Date().toISOString(),
            });
        } catch (error: any) {
            return res.status(500).json({ message: "Error verificando salud OLT", error: error.message });
        }
    },

    // Batch: estado de todas las ONUs en una sola llamada (usa cache 5min)
    // GET /api/olt/all-onu-status
    getAllOnuStatus: async (req: Request, res: Response) => {
        try {
            const oltService = new OltService();
            const statusMap = await oltService.getAllOnuStatusMap();
            return res.json({ message: "Estados de ONUs obtenidos", data: statusMap });
        } catch (error: any) {
            console.error("Error obteniendo estados de ONUs:", error);
            return res.status(500).json({ message: "Error al consultar estados OLT", error: error.message });
        }
    },

    // Control directo de una ONU por puerto, sin que exista como instalación
    // en el CRM (ej. la ONU "IMV - CASA" de la casa del admin).
    // GET /api/olt/onu?ponId=0/0/3&onuId=3
    getOnuByPort: async (req: Request, res: Response) => {
        try {
            const ponId = String(req.query.ponId || "");
            const onuId = parseInt(String(req.query.onuId || ""), 10);
            if (!ponId || isNaN(onuId)) {
                return res.status(400).json({ message: "Parámetros ponId y onuId son requeridos" });
            }

            const onu = await new OltService().getOnuByPonPort(ponId, onuId);
            if (!onu) {
                return res.status(404).json({ message: `ONU ${ponId}:${onuId} no encontrada en la OLT` });
            }

            return res.json({
                data: {
                    ponId: onu.PonId,
                    onuId: onu.OnuId,
                    desc: onu.OnuDesc,
                    sn: onu.PonSn,
                    runningState: onu.RunningState,
                    controlFlag: onu.ControlFlag,
                    configState: onu.ConfigState,
                },
            });
        } catch (error: any) {
            console.error("Error consultando ONU por puerto:", error);
            return res.status(500).json({ message: "Error al comunicar con la OLT", error: error.message });
        }
    },

    // POST /api/olt/onu/toggle  { ponId, onuId, enable }
    toggleOnuByPort: async (req: Request, res: Response) => {
        try {
            const { ponId, onuId, enable } = req.body || {};
            if (!ponId || onuId === undefined || typeof enable !== "boolean") {
                return res.status(400).json({ message: "Body requerido: { ponId, onuId, enable: boolean }" });
            }

            const oltService = new OltService();
            if (enable) {
                await oltService.activateOnu(String(ponId), String(onuId));
            } else {
                await oltService.deactivateOnu(String(ponId), String(onuId));
            }

            return res.json({
                message: `ONU ${ponId}:${onuId} ${enable ? "activada" : "desactivada"} en la OLT`,
                data: { ponId, onuId, enable },
            });
        } catch (error: any) {
            console.error("Error cambiando estado de ONU por puerto:", error);
            return res.status(500).json({ message: "Error al comunicar con la OLT", error: error.message });
        }
    },

    /**
     * Sincroniza la ONU con la OLT en ambos sentidos:
     *  1. Busca el SN de la instalación en la OLT y renombra la descripción
     *     (OnuDesc) con el nombre del cliente.
     *  2. Extrae PonId/OnuId de la OLT y los guarda en la instalación (CRM).
     * POST /api/installations/:installationId/sync-olt
     */
    syncOnuInfo: async (req: Request, res: Response) => {
        try {
            const { installationId } = req.params;
            if (!installationId || isNaN(Number(installationId))) {
                return res.status(400).json({ message: "installationId inválido" });
            }

            const installationRepository = AppDataSource.getRepository(Installation);
            const installation = await installationRepository.findOne({
                where: { id: parseInt(installationId, 10) },
                relations: { client: true },
            });

            if (!installation) {
                return res.status(404).json({ message: "Instalación no encontrada" });
            }
            if (!installation.onuSerialNumber) {
                return res.status(400).json({ message: "La instalación no tiene número de serie de ONU registrado" });
            }

            const clientName = installation.client?.fullName?.trim();
            if (!clientName) {
                return res.status(400).json({ message: "El cliente no tiene nombre registrado para renombrar la ONU" });
            }

            const oltService = new OltService();
            const onu = await oltService.getOnuBySerial(installation.onuSerialNumber);
            if (!onu) {
                return res.status(404).json({
                    message: `ONU ${installation.onuSerialNumber} no encontrada en la OLT`,
                });
            }

            // 1. Renombrar en la OLT solo si el nombre actual difiere
            const previousDesc = onu.OnuDesc || "";
            let renamed = false;
            if (previousDesc.trim().toUpperCase() !== clientName.toUpperCase()) {
                await oltService.renameOnu(onu.PonId, String(onu.OnuId), clientName);
                renamed = true;
            }

            // 2. Completar PonId/OnuId en el CRM
            const updatedFields: string[] = [];
            if (installation.ponId !== onu.PonId) {
                installation.ponId = onu.PonId;
                updatedFields.push("ponId");
            }
            if (installation.onuId !== String(onu.OnuId)) {
                installation.onuId = String(onu.OnuId);
                updatedFields.push("onuId");
            }
            if (updatedFields.length > 0) {
                await installationRepository.save(installation);
            }

            return res.json({
                message: renamed
                    ? `ONU renombrada a "${clientName}" y datos de OLT actualizados en el CRM`
                    : `ONU ya estaba nombrada; datos de OLT verificados en el CRM`,
                data: {
                    installationId: installation.id,
                    clientId: installation.client?.id,
                    clientName,
                    sn: installation.onuSerialNumber,
                    ponId: onu.PonId,
                    onuId: String(onu.OnuId),
                    previousDesc,
                    newDesc: clientName,
                    renamed,
                    updatedFields,
                    online: onu.RunningState === 1,
                    controlFlag: onu.ControlFlag,
                },
            });
        } catch (error: any) {
            console.error("Error en sync ONU↔OLT:", error);
            return res.status(500).json({ message: "Error al sincronizar con la OLT", error: error.message });
        }
    },
};
