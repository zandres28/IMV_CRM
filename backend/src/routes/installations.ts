import { Router } from 'express';
import { InstallationController } from '../controllers/InstallationController';
import { OltController } from '../controllers/OltController';
import { requirePermission } from '../middlewares/permissions.middleware';
import { PERMISSIONS } from '../utils/permissions';

const router = Router();
const installationController = new InstallationController();

// Crear una nueva instalación
router.post('/', requirePermission(PERMISSIONS.INSTALLATIONS.CREATE), (req, res) => installationController.createInstallation(req, res));

// Obtener instalaciones por cliente
router.get('/client/:clientId', requirePermission(PERMISSIONS.INSTALLATIONS.VIEW), (req, res) => installationController.getInstallationsByClient(req, res));

// Actualizar una instalación
router.put('/:id', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), (req, res) => installationController.updateInstallation(req, res));

// Obtener historial de velocidad de una instalación
router.get('/:installationId/speed-history', requirePermission(PERMISSIONS.INSTALLATIONS.VIEW), (req, res) => installationController.getSpeedHistory(req, res));

// Cambiar estado del servicio
router.patch('/:id/status', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), (req, res) => installationController.changeServiceStatus(req, res));

// Eliminar una instalación
router.delete('/:id', requirePermission(PERMISSIONS.INSTALLATIONS.DELETE), (req, res) => installationController.deleteInstallation(req, res));

// Restaurar una instalación soft-deleted
router.patch('/:id/restore', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), (req, res) => installationController.restoreInstallation(req, res));

// Buscar por Serial ONU
router.get('/search/onu/:serial', requirePermission(PERMISSIONS.INSTALLATIONS.VIEW), (req, res) => installationController.searchByOnuSerial(req, res));

// Buscar por Etiqueta NAP
router.get('/search/label/:label', requirePermission(PERMISSIONS.INSTALLATIONS.VIEW), (req, res) => installationController.searchByNapLabel(req, res));

// Instalaciones agendadas (agenda de instalaciones pendientes)
router.get('/scheduled', requirePermission(PERMISSIONS.INSTALLATIONS.VIEW), (req, res) => installationController.getScheduled(req, res));

// Puntos georreferenciados para el mapa (técnicos) y puntos libres reutilizables (?reusable=true)
router.get('/map', requirePermission(PERMISSIONS.INSTALLATIONS.VIEW), (req, res) => installationController.getMapData(req, res));

// Ubicar / corregir la posición del punto en el mapa
router.patch('/:id/location', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), (req, res) => installationController.updateLocation(req, res));

// Sugerir coordenadas a partir de la dirección del cliente (Nominatim / OSM)
router.post('/:id/geocode', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), (req, res) => installationController.geocodeLocation(req, res));

// Reiniciar ONU/ONT desde OLT
router.post('/:installationId/reboot', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), OltController.rebootOnu);

// Activar/Desactivar servicio en OLT
router.post('/:installationId/olt-service', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), OltController.toggleService);

// Pausa temporal: apaga la ONU, no se cobra y se reanuda sola en la fecha indicada
router.post('/:id/pause', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), (req, res) => installationController.pauseInstallation(req, res));

// Reanudar un servicio pausado o suspendido
router.post('/:id/resume', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), (req, res) => installationController.resumeInstallation(req, res));

// Obtener estado de ONU (Online/Offline)
router.get('/:installationId/onu-status', requirePermission(PERMISSIONS.INSTALLATIONS.VIEW), OltController.getOnuRunState);

// Sincronizar ONU con la OLT: renombra OnuDesc con el nombre del cliente
// y completa ponId/onuId en el CRM (búsqueda por número de serie)
router.post('/:installationId/sync-olt', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), OltController.syncOnuInfo);

// Sincronizar en lote las ONU pendientes (escaneadas pero aún sin PonId/OnuId)
router.post('/sync-pending', requirePermission(PERMISSIONS.INSTALLATIONS.EDIT), (req, res) => installationController.syncPendingOnus(req, res));

export default router;