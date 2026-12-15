import { Response } from 'express';
import { In } from 'typeorm';
import { AppDataSource } from '../config/database';
import { Installation } from '../entities/Installation';
import { SpeedHistory } from '../entities/SpeedHistory';
import { Client } from '../entities/Client';
import { ServicePlan } from '../entities/ServicePlan';
import { Payment } from '../entities/Payment';
import { User } from '../entities/User';
import { Interaction } from '../entities/Interaction';
import { InteractionType } from '../entities/InteractionType';
import { Technician } from '../entities/Technician';
import { NotificationService } from '../services/NotificationService';
import { GeocodingService } from '../services/GeocodingService';
import { AuthRequest } from '../middlewares/auth.middleware';
import { hasPermission, PERMISSIONS, getDataScopeForUser } from '../utils/permissions';
import { createNoteInteraction } from '../utils/interactionUtils';
import { OltService } from '../services/OltService';
import { syncInstallationWithOltSafe, syncPendingOnus } from '../services/onuSync';
import { pauseInstallation, resumeInstallation, recordPaymentSuspension, closeOpenSuspensions } from '../services/ServiceSuspensionService';
import { recalculatePendingMonthlyInvoice } from '../utils/billingCalc';

export class InstallationController {
    /** Estados válidos de instalación, usados por los filtros del mapa. */
    private static readonly MAP_STATUSES = ['activo', 'suspendido', 'retirado'];

    private installationRepository = AppDataSource.getRepository(Installation);
    private speedHistoryRepository = AppDataSource.getRepository(SpeedHistory);
    private clientRepository = AppDataSource.getRepository(Client);

    // Convierte 'YYYY-MM-DD' a fecha local para evitar desfases por zona horaria
    private parseLocalDate(value: string | Date | undefined): Date | undefined {
        if (!value) return undefined;
        if (value instanceof Date) return value;
        if (/T/.test(value)) return new Date(value);
        const [y, m, d] = value.split('-').map(Number);
        if (!y || !m || !d) return new Date(value);
        return new Date(y, m - 1, d);
    }

    // El técnico (installations.assigned) solo puede tocar sus propias instalaciones.
    private canEditInstallation(req: AuthRequest, installation: Installation): boolean {
        if (getDataScopeForUser(req.user) !== 'assigned') return true;
        return installation.technician === `${req.user!.firstName} ${req.user!.lastName}`;
    }

    async createInstallation(req: AuthRequest, res: Response) {
        try {
            // Verificar permiso para crear instalaciones
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.CREATE)) {
                return res.status(403).json({ 
                    message: 'No tienes permiso para crear instalaciones' 
                });
            }
            const {
                clientId,
                servicePlanId,
                serviceType,
                speedMbps,
                routerModel,
                onuSerialNumber,
                ipAddress,
                technician,
                notes,
                monthlyFee,
                installationDate,
                ponId,
                onuId,
                napLabel,
                installationFee,
                scheduledTimeSlot,
            } = req.body;

            const client = await this.clientRepository.findOne({ where: { id: clientId } });
            if (!client) {
                return res.status(404).json({ message: 'Cliente no encontrado' });
            }

            const installation = this.installationRepository.create({
                client,
                serviceType,
                speedMbps,
                routerModel,
                onuSerialNumber: onuSerialNumber?.trim() || undefined,
                ponId,
                onuId,
                napLabel,
                ipAddress,
                technician,
                notes,
                monthlyFee,
                installationFee: installationFee || 0,
                installationDate: this.parseLocalDate(installationDate)!,
                scheduledTimeSlot: scheduledTimeSlot || null,
                isActive: true,
                isDeleted: false,
                deletedAt: null,
            });

            // Validate ONU-SN uniqueness if provided
            if (onuSerialNumber) {
                // Check if SN exists in ACTIVE or SUSPENDED installations (not retired/cancelled)
                const existing = await this.installationRepository.findOne({ 
                    where: { 
                        onuSerialNumber,
                        serviceStatus: In(['activo', 'suspendido']),
                        isDeleted: false
                    } 
                });
                
                if (existing) {
                    return res.status(409).json({ message: 'El ONU-SN ya está asignado a otra instalación activa' });
                }
            }

            // If a servicePlanId is provided, link it and snapshot its values
            if (servicePlanId) {
                const plan = await AppDataSource.getRepository(ServicePlan).findOne({ where: { id: parseInt(servicePlanId) } });
                if (plan) {
                    installation.servicePlan = plan;
                    installation.serviceType = plan.name;
                    installation.speedMbps = plan.speedMbps;
                    installation.monthlyFee = Number(plan.monthlyFee);
                }
            }

            await this.installationRepository.save(installation);

            // Copiar nombre del cliente a la OLT y traer PonId/OnuId de la OLT al CRM
            // (best-effort: si la OLT no responde, la instalación se crea igual)
            const onuSync = await syncInstallationWithOltSafe(installation.id);
            if (onuSync) {
                installation.ponId = onuSync.ponId;
                installation.onuId = onuSync.onuId;
            }

            // Notificación e interacción para el técnico
            if (technician) {
                let createdInteractionId: number | null = null;
                let techEntity: Technician | null = null;

                // Helper: normalizar cadena eliminando acentos, espacios extra y poniendo en minúsculas
                const normStr = (s: string) =>
                    (s || '').toLowerCase().trim().replace(/\s+/g, ' ')
                        .normalize('NFD').replace(/[\u0300-\u036f]/g, '');

                const normalizedTechName = normStr(technician);

                // Crear interacción CRM para el técnico
                try {
                    const techRepo = AppDataSource.getRepository(Technician);
                    // Primero búsqueda exacta, luego fuzzy por nombre si no encontró
                    techEntity = await techRepo.findOne({ where: { name: technician } });
                    if (!techEntity) {
                        const allTechs = await techRepo.find();
                        techEntity = allTechs.find(t => normStr(t.name) === normalizedTechName) || null;
                    }

                    console.log(`[Notification] Técnico buscado: "${technician}" → entidad encontrada: ${techEntity ? `ID ${techEntity.id} userId=${techEntity.userId}` : 'NO ENCONTRADA'}`);
                    
                    if (techEntity) {
                        const typeRepo = AppDataSource.getRepository(InteractionType);
                        let type = await typeRepo.findOne({ where: { name: 'Asignación' } });
                        if (!type) type = await typeRepo.findOne({ where: { name: 'solicitud_servicio' } });
                        if (!type) {
                            const types = await typeRepo.find();
                            type = types[0];
                        }

                        if (type) {
                            const interaction = new Interaction();
                            interaction.clientId = client.id;
                            interaction.assignedToTechnicianId = techEntity.id;
                            interaction.description = `Instalación asignada: ${installation.serviceType} - ${installationDate}`;
                            interaction.subject = 'Instalación asignada';
                            interaction.status = 'pendiente';
                            interaction.priority = 'media';
                            interaction.interactionType = type;

                            const savedInteraction = await AppDataSource.getRepository(Interaction).save(interaction);
                            createdInteractionId = savedInteraction.id;
                        }
                    }
                } catch (error) {
                    console.error('Error al crear interacción de técnico:', error);
                }

                // Notificar al técnico asignado
                try {
                    const userRepo = AppDataSource.getRepository(User);
                    let techUser: User | null = null;

                    // 1. Prioridad: enlace directo userId en la entidad Technician
                    if (techEntity?.userId) {
                        techUser = await userRepo.findOne({ where: { id: techEntity.userId } }) || null;
                        console.log(`[Notification] Paso 1 (userId=${techEntity.userId}): ${techUser ? `encontrado ${techUser.email}` : 'no encontrado'}`);
                    }

                    // 2. Fallback: buscar por email del técnico
                    if (!techUser && techEntity?.email) {
                        techUser = await userRepo.findOne({ where: { email: techEntity.email } }) || null;
                        console.log(`[Notification] Paso 2 (email=${techEntity.email}): ${techUser ? `encontrado ${techUser.email}` : 'no encontrado'}`);
                    }

                    // 3. Último recurso: comparación por nombre normalizando acentos
                    if (!techUser) {
                        const allUsers = await userRepo.find();
                        techUser = allUsers.find(u => {
                            const fullName = normStr(`${u.firstName || ''} ${u.lastName || ''}`);
                            return fullName === normalizedTechName ||
                                   fullName.includes(normalizedTechName) ||
                                   normalizedTechName.includes(fullName);
                        }) || null;
                        console.log(`[Notification] Paso 3 (fuzzy nombre="${technician}"): ${techUser ? `encontrado ${techUser.email}` : 'NO encontrado'}`);
                        if (!techUser) {
                            console.warn(`[Notification] ⚠ Sin usuario para técnico "${technician}". Vincule el técnico a un Usuario CRM en Administración > Técnicos.`);
                        }
                    }

                    if (techUser) {
                        const linkBase = `/clients/${client.id}?tab=crm`;
                        const link = createdInteractionId ? `${linkBase}&interactionId=${createdInteractionId}` : linkBase;
                        await NotificationService.create(
                            techUser,
                            `Nueva instalación asignada - Cliente: ${client.fullName}`,
                            link
                        );
                        console.log(`[Notification] ✓ Notificación enviada a ${techUser.email}`);
                    }
                } catch (error) {
                    console.error('Error al enviar notificación:', error);
                }
            }

            // Crear interacción si hay nota
            if (notes) {
                await createNoteInteraction(
                    client.id, 
                    notes, 
                    'Instalación (Creación)', 
                    req.user ? req.user.id : undefined
                );
            }

            // Crear pago inmediato si hay installationFee > 0
            if (installationFee && Number(installationFee) > 0) {
                const paymentRepo = AppDataSource.getRepository(Payment);
                const instDate = this.parseLocalDate(installationDate)!;
                const monthNames = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 
                                   'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
                
                const payment = paymentRepo.create({
                    client,
                    installation,
                    amount: Number(installationFee),
                    paymentMonth: monthNames[instDate.getMonth()],
                    paymentYear: instDate.getFullYear(),
                    dueDate: instDate, // Vence el mismo día de la instalación
                    status: 'pagado',
                    paymentDate: instDate,
                    paymentType: 'installation',
                    servicePlanAmount: 0,
                    additionalServicesAmount: 0,
                    productInstallmentsAmount: 0,
                    installationFeeAmount: Number(installationFee),
                    outageDiscountAmount: 0,
                    outageDays: 0,
                    notes: 'Cobro de instalación'
                });

                await paymentRepo.save(payment);
            }

            return res.status(201).json(installation);
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al crear la instalación' });
        }
    }

    async getInstallationsByClient(req: AuthRequest, res: Response) {
        try {
            // Verificar permiso para ver instalaciones
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.VIEW)) {
                return res.status(403).json({ 
                    message: 'No tienes permiso para ver instalaciones' 
                });
            }

            const { clientId } = req.params;
            const includeDeleted = String(req.query.includeDeleted || 'false') === 'true';
            const where: any = { client: { id: parseInt(clientId) } };
            if (!includeDeleted) where.isDeleted = false;

            // Filtrar por técnico si no es admin
            const dataScope = getDataScopeForUser(req.user!);
            if (dataScope === 'assigned') {
                // Solo técnico puede ver sus instalaciones asignadas
                const technicianName = `${req.user!.firstName} ${req.user!.lastName}`;
                where.technician = technicianName;
            }
            // Si es 'all' (admin/operador), no aplica filtro adicional
            // Si es 'own' (usuario), no debería tener acceso a instalaciones (permiso denegado arriba)
            const installations = await this.installationRepository.find({
                where,
                relations: ['speedHistory', 'servicePlan', 'serviceSuspensions'],
                order: { created_at: 'DESC' }
            });
            return res.json(installations);
        } catch (error: any) {
            console.error('Error en getInstallationsByClient:', error);
            console.error('Stack:', error.stack);
            return res.status(500).json({ message: 'Error al obtener las instalaciones', error: error.message });
        }
    }

    async updateInstallation(req: AuthRequest, res: Response) {
        try {
            // Verificar permiso básico para editar instalaciones
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.EDIT)) {
                return res.status(403).json({ 
                    message: 'No tienes permiso para editar instalaciones' 
                });
            }
            const { id } = req.params;
            const {
                servicePlanId,
                serviceType,
                speedMbps,
                routerModel,
                onuSerialNumber,
                ipAddress,
                technician,
                notes,
                monthlyFee,
                installationFee,
                serviceStatus,
                installationDate,
                retirementDate,
                ponId,
                onuId,
                napLabel,
                scheduledTimeSlot,
            } = req.body;

            const installation = await this.installationRepository.findOne({
                where: { id: parseInt(id) },
                relations: ['servicePlan', 'client']
            });

            if (!installation) {
                return res.status(404).json({ message: 'Instalación no encontrada' });
            }
            if (!this.canEditInstallation(req, installation)) {
                return res.status(403).json({ message: 'Solo puedes editar las instalaciones asignadas a ti' });
            }

            // If servicePlanId provided, update relation and snapshot values
            if (servicePlanId) {
                const plan = await AppDataSource.getRepository(ServicePlan).findOne({ where: { id: parseInt(servicePlanId) } });
                if (plan) {
                    // If speed changes due to plan change, log history
                    if (plan.speedMbps !== installation.speedMbps) {
                        const history = new SpeedHistory();
                        history.installation = { id: installation.id } as Installation;
                        history.previousSpeed = installation.speedMbps;
                        history.newSpeed = plan.speedMbps;
                        history.reason = (req.body.speedChangeReason || 'Cambio de plan') as string;
                        await this.speedHistoryRepository.save(history);
                    }

                    installation.servicePlan = plan;
                    installation.serviceType = plan.name;
                    installation.speedMbps = plan.speedMbps;
                    installation.monthlyFee = Number(plan.monthlyFee);
                }
            }

            // Validate ONU-SN uniqueness if changed/provided
            let snAssigned = false;
            if (onuSerialNumber !== undefined && String(onuSerialNumber).trim() !== (installation.onuSerialNumber || '')) {
                const newSn = String(onuSerialNumber).trim();
                if (newSn) {
                    const existing = await this.installationRepository.findOne({ 
                        where: { 
                            onuSerialNumber: newSn,
                            serviceStatus: In(['activo', 'suspendido']),
                            isDeleted: false
                        } 
                    });
                    
                    if (existing && existing.id !== installation.id) {
                        return res.status(409).json({ message: 'El ONU-SN ya está asignado a otra instalación activa' });
                    }
                    installation.onuSerialNumber = newSn;
                    snAssigned = true;
                } else {
                    // Vacío = ONU aún no asignada: se guarda NULL (no un serial falso)
                    (installation as any).onuSerialNumber = null;
                }
            }

            // If speed explicitly provided and different, log history
            if (speedMbps !== undefined && speedMbps !== installation.speedMbps) {
                const history2 = new SpeedHistory();
                history2.installation = { id: installation.id } as Installation;
                history2.previousSpeed = installation.speedMbps;
                history2.newSpeed = speedMbps;
                history2.reason = (req.body.speedChangeReason || 'Actualización de velocidad') as string;
                await this.speedHistoryRepository.save(history2);
                installation.speedMbps = speedMbps;
            }

            const updateFields: any = {
                routerModel,
                ipAddress,
                technician,
                notes,
                serviceStatus,
                installationDate: installationDate ? this.parseLocalDate(installationDate)! : installation.installationDate,
                retirementDate: retirementDate ? this.parseLocalDate(retirementDate) : (retirementDate === null ? null : installation.retirementDate)
            };
            if (ponId !== undefined) updateFields.ponId = ponId;
            if (onuId !== undefined) updateFields.onuId = onuId;
            if (napLabel !== undefined) updateFields.napLabel = napLabel;
            if (scheduledTimeSlot !== undefined) updateFields.scheduledTimeSlot = scheduledTimeSlot || null;
            if (monthlyFee !== undefined) {
                updateFields.monthlyFee = monthlyFee;
            }
            if (installationFee !== undefined) {
                updateFields.installationFee = installationFee;
            }

            // Crear interacción si la nota ha cambiado y no está vacía
            if (notes !== undefined && notes !== installation.notes && notes.trim() !== '') {
                if (installation.client) {
                     await createNoteInteraction(
                        installation.client.id, 
                        notes, 
                        'Instalación (Actualización)', 
                        req.user ? req.user.id : undefined
                    );
                }
            }

            const previousServiceStatus = installation.serviceStatus;
            Object.assign(installation, updateFields);

            // Sincronizar isActive con serviceStatus
            if (serviceStatus) {
                installation.isActive = serviceStatus === 'activo';
                // Registrar fecha de suspensión o limpiar al reactivar
                if (serviceStatus === 'suspendido') {
                    installation.suspendedAt = new Date();
                } else if (serviceStatus === 'activo') {
                    installation.suspendedAt = null;
                    // Limpiar fecha de retiro anterior al reactivar (nueva instalación)
                    installation.retirementDate = undefined;
                }
            }

            await this.installationRepository.save(installation);

            // Al asignar/cambiar la ONU: copiar el nombre del cliente a la OLT
            // y traer PonId/OnuId de la OLT al CRM (best-effort)
            if (snAssigned) {
                await syncInstallationWithOltSafe(installation.id);
            }

            // Registrar/cerrar el periodo de suspensión para el prorrateo de la factura
            if (serviceStatus && serviceStatus !== previousServiceStatus) {
                if (serviceStatus === 'suspendido') {
                    await recordPaymentSuspension(installation);
                } else if (serviceStatus === 'activo') {
                    await closeOpenSuspensions(installation.id);
                }
                if (installation.client) {
                    await recalculatePendingMonthlyInvoice(installation.client.id);
                }
            }

            // Recargar la instalación con el historial actualizado
            const updatedInstallation = await this.installationRepository.findOne({
                where: { id: parseInt(id) },
                relations: ['speedHistory', 'servicePlan']
            });
            if (updatedInstallation) {
                console.log('[SpeedHistory] Response size:', updatedInstallation.speedHistory?.length || 0);
            }

            return res.json(updatedInstallation);
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al actualizar la instalación' });
        }
    }

    /**
     * Enlaza las ONU escaneadas que ya aparecen registradas en la OLT
     * (PonId/OnuId + nombre del cliente). Se lanza a mano desde el listado
     * de instalaciones para no estar consultando la OLT periódicamente.
     * POST /api/installations/sync-pending
     */
    async syncPendingOnus(_req: AuthRequest, res: Response) {
        try {
            const result = await syncPendingOnus();
            return res.json(result);
        } catch (error: any) {
            console.error('Error sincronizando ONUs pendientes:', error);
            return res.status(500).json({ message: 'Error al sincronizar con la OLT', error: error.message });
        }
    }

    async getSpeedHistory(req: AuthRequest, res: Response) {
        try {
            // Verificar permiso para ver instalaciones
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.VIEW)) {
                return res.status(403).json({ 
                    message: 'No tienes permiso para ver el historial de velocidad' 
                });
            }
            const { installationId } = req.params;
            const speedHistory = await this.speedHistoryRepository.find({
                where: { installation: { id: parseInt(installationId) } },
                order: { changeDate: 'DESC' }
            });
            return res.json(speedHistory);
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al obtener el historial de velocidad' });
        }
    }

    async changeServiceStatus(req: AuthRequest, res: Response) {
        try {
            // Verificar permiso para editar instalaciones
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.EDIT)) {
                return res.status(403).json({ 
                    message: 'No tienes permiso para cambiar el estado del servicio' 
                });
            }
            const { id } = req.params;
            const { serviceStatus } = req.body;

            const installation = await this.installationRepository.findOne({
                where: { id: parseInt(id) },
                relations: ['client']
            });

            if (!installation) {
                return res.status(404).json({ message: 'Instalación no encontrada' });
            }
            if (!this.canEditInstallation(req, installation)) {
                return res.status(403).json({ message: 'Solo puedes editar las instalaciones asignadas a ti' });
            }

            const previousServiceStatus = installation.serviceStatus;
            installation.serviceStatus = serviceStatus;
            installation.isActive = serviceStatus === 'activo';
            // Registrar fecha de suspensión o limpiar al reactivar
            if (serviceStatus === 'suspendido') {
                installation.suspendedAt = new Date();
            } else if (serviceStatus === 'activo') {
                installation.suspendedAt = null;
                // Limpiar fecha de retiro anterior al reactivar (nueva instalación)
                installation.retirementDate = undefined;
            }

            await this.installationRepository.save(installation);

            if (serviceStatus !== previousServiceStatus) {
                if (serviceStatus === 'suspendido') {
                    await recordPaymentSuspension(installation);
                } else if (serviceStatus === 'activo') {
                    await closeOpenSuspensions(installation.id);
                }
                if (installation.client) {
                    await recalculatePendingMonthlyInvoice(installation.client.id);
                }
            }

            return res.json(installation);
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al cambiar el estado del servicio' });
        }
    }

    /** Pausa temporal (vacaciones, dinero, emergencia): no se cobra y la ONU se apaga. */
    async pauseInstallation(req: AuthRequest, res: Response) {
        try {
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.EDIT)) {
                return res.status(403).json({ message: 'No tienes permiso para pausar el servicio' });
            }
            const installation = await this.installationRepository.findOne({
                where: { id: parseInt(req.params.id) }
            });
            if (!installation) {
                return res.status(404).json({ message: 'Instalación no encontrada' });
            }
            if (!this.canEditInstallation(req, installation)) {
                return res.status(403).json({ message: 'Solo puedes editar las instalaciones asignadas a ti' });
            }

            const { until, notes } = req.body;
            const updated = await pauseInstallation(installation.id, until || null, notes);
            return res.json({ message: 'Servicio pausado correctamente', installation: updated });
        } catch (error: any) {
            console.error('Error al pausar el servicio:', error);
            return res.status(500).json({ message: error.message || 'Error al pausar el servicio' });
        }
    }

    /** Reanuda una instalación pausada (o cerrada por morosidad) y enciende la ONU. */
    async resumeInstallation(req: AuthRequest, res: Response) {
        try {
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.EDIT)) {
                return res.status(403).json({ message: 'No tienes permiso para reanudar el servicio' });
            }
            const installation = await this.installationRepository.findOne({
                where: { id: parseInt(req.params.id) }
            });
            if (!installation) {
                return res.status(404).json({ message: 'Instalación no encontrada' });
            }
            if (!this.canEditInstallation(req, installation)) {
                return res.status(403).json({ message: 'Solo puedes editar las instalaciones asignadas a ti' });
            }

            const updated = await resumeInstallation(installation.id);
            return res.json({ message: 'Servicio reanudado correctamente', installation: updated });
        } catch (error: any) {
            console.error('Error al reanudar el servicio:', error);
            return res.status(500).json({ message: error.message || 'Error al reanudar el servicio' });
        }
    }

    /**
     * Eliminar una instalación.
     * Reglas propuestas:
     *  - Permitir eliminación de instalaciones en cualquier estado (active/suspended/cancelled)
     *    siempre que no existan pagos mensuales PENDIENTES o VENCIDOS asociados explícitamente a esta instalación.
     *  - Si hay pagos 'pending' u 'overdue' vinculados (campo installation_id en payments), bloquear.
     *  - Si la instalación está activa, se permite eliminar (se asume que el negocio desea limpieza manual),
     *    pero podría requerir confirmación en frontend.
     */
    async deleteInstallation(req: AuthRequest, res: Response) {
        try {
            // Verificar permiso para eliminar instalaciones
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.DELETE)) {
                return res.status(403).json({ 
                    message: 'No tienes permiso para eliminar instalaciones' 
                });
            }
            const { id } = req.params;
            const installationId = parseInt(id);

            const installation = await this.installationRepository.findOne({ where: { id: installationId } });
            if (!installation) {
                return res.status(404).json({ message: 'Instalación no encontrada' });
            }

            // Soft delete: marcar como eliminada y desvincular payments
            if (installation.isDeleted) {
                return res.status(200).json({ message: 'La instalación ya estaba eliminada' });
            }

            installation.isDeleted = true;
            installation.deletedAt = new Date();
            await this.installationRepository.save(installation);

            // Desasociar pagos de esta instalación para evitar referencias a una instalación eliminada
            const paymentRepo = AppDataSource.getRepository(Payment);
            await paymentRepo
                .createQueryBuilder()
                .update(Payment)
                .set({ installation: null as any })
                .where('installationId = :installationId', { installationId })
                .execute();

            return res.json({ message: 'Instalación eliminada (soft delete) con éxito' });
        } catch (error: any) {
            console.error('Error al eliminar instalación:', error);
            // Traducir errores de FK si aparecieran (poco probable debido a cascade en SpeedHistory)
            if (error.code === 'ER_ROW_IS_REFERENCED_2') {
                return res.status(400).json({
                    message: 'No se puede eliminar: la instalación tiene datos asociados',
                    hint: 'Revisa pagos u otros registros vinculados antes de eliminar',
                    detail: error.sqlMessage
                });
            }
            return res.status(500).json({ message: 'Error al eliminar la instalación', error: error.message || error });
        }
    }

    async restoreInstallation(req: AuthRequest, res: Response) {
        try {
            // Verificar permiso para editar instalaciones (restaurar requiere edición)
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.EDIT)) {
                return res.status(403).json({ 
                    message: 'No tienes permiso para restaurar instalaciones' 
                });
            }
            const { id } = req.params;
            const installationId = parseInt(id);

            const installation = await this.installationRepository.findOne({ where: { id: installationId } });
            if (!installation) return res.status(404).json({ message: 'Instalación no encontrada' });
            if (!this.canEditInstallation(req, installation)) {
                return res.status(403).json({ message: 'Solo puedes editar las instalaciones asignadas a ti' });
            }

            installation.isDeleted = false;
            installation.deletedAt = null;
            await this.installationRepository.save(installation);
            return res.json({ message: 'Instalación restaurada con éxito' });
        } catch (error) {
            console.error('Error al restaurar instalación:', error);
            return res.status(500).json({ message: 'Error al restaurar la instalación' });
        }
    }

    /**
     * Buscar instalación por Serial de ONU (routerSerialNumber)
     * GET /api/installations/search/onu/:serial
     */
    async searchByOnuSerial(req: AuthRequest, res: Response) {
        try {
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.VIEW)) {
                return res.status(403).json({ message: 'Sin permiso para ver instalaciones' });
            }

            const { serial } = req.params;
            if (!serial) {
                return res.status(400).json({ message: 'El serial es requerido' });
            }

            const installation = await this.installationRepository.findOne({
                where: {
                    onuSerialNumber: serial,
                    isDeleted: false
                },
                relations: ['client', 'servicePlan']
            });

            if (!installation) {
                return res.status(404).json({ message: 'No se encontró instalación con ese serial de ONU' });
            }

            return res.json(installation);
        } catch (error) {
            console.error('Error buscando por serial:', error);
            return res.status(500).json({ message: 'Error en la búsqueda por serial' });
        }
    }

    /**
     * Buscar instalaciones por etiqueta NAP (napLabel)
     * GET /api/installations/search/label/:label
     */
    async searchByNapLabel(req: AuthRequest, res: Response) {
        try {
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.VIEW)) {
                return res.status(403).json({ message: 'Sin permiso para ver instalaciones' });
            }

            const { label } = req.params;
            if (!label) {
                return res.status(400).json({ message: 'La etiqueta es requerida' });
            }

            // Búsqueda LIKE para encontrar coincidencias parciales
            const installations = await this.installationRepository
                .createQueryBuilder('installation')
                .leftJoinAndSelect('installation.client', 'client')
                .leftJoinAndSelect('installation.servicePlan', 'servicePlan')
                .where('installation.napLabel LIKE :label', { label: `%${label}%` })
                .andWhere('installation.isDeleted = :isDeleted', { isDeleted: false })
                .getMany();

            return res.json(installations);
        } catch (error) {
            console.error('Error buscando por etiqueta:', error);
            return res.status(500).json({ message: 'Error en la búsqueda por etiqueta' });
        }
    }

    /**
     * Obtener instalaciones agendadas (con fecha de instalación)
     * GET /api/installations/scheduled?from=YYYY-MM-DD&to=YYYY-MM-DD
     */
    async getScheduled(req: AuthRequest, res: Response) {
        try {
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.VIEW)) {
                return res.status(403).json({ message: 'Sin permiso para ver instalaciones' });
            }

            const { from, to } = req.query as { from?: string; to?: string };

            let qb = this.installationRepository
                .createQueryBuilder('installation')
                .leftJoinAndSelect('installation.client', 'client')
                .leftJoinAndSelect('installation.servicePlan', 'servicePlan')
                .where('installation.isDeleted = :isDeleted', { isDeleted: false })
                .orderBy('installation.installationDate', 'ASC')
                .addOrderBy('installation.scheduledTimeSlot', 'ASC');

            if (from) {
                qb = qb.andWhere('installation.installationDate >= :from', { from });
            }
            if (to) {
                qb = qb.andWhere('installation.installationDate <= :to', { to });
            }

            const installations = await qb.getMany();
            return res.json(installations);
        } catch (error) {
            console.error('Error obteniendo instalaciones agendadas:', error);
            return res.status(500).json({ message: 'Error al obtener instalaciones agendadas' });
        }
    }

    /**
     * GET /api/installations/map
     *
     * Puntos de instalación georreferenciados para el mapa de técnicos.
     * Query: status=activo,suspendido,retirado · city · sucursal · technician ·
     * reusable=true (solo puntos libres, es decir instalaciones retiradas) ·
     * withLocation=all (incluye las que aún no tienen coordenada) · q (texto libre)
     */
    async getMapData(req: AuthRequest, res: Response) {
        try {
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.VIEW)) {
                return res.status(403).json({ message: 'Sin permiso para ver instalaciones' });
            }

            const { status, city, sucursal, technician, reusable, withLocation, q } =
                req.query as Record<string, string | undefined>;

            let qb = this.installationRepository
                .createQueryBuilder('installation')
                .leftJoinAndSelect('installation.client', 'client')
                .leftJoinAndSelect('installation.servicePlan', 'servicePlan')
                .where('installation.isDeleted = :isDeleted', { isDeleted: false });

            if (reusable === 'true') {
                // Punto libre: la instalación fue retirada, el drop/puerto quedó disponible
                qb = qb.andWhere('installation.serviceStatus = :retired', { retired: 'retirado' });
            } else if (status) {
                const statuses = status
                    .split(',')
                    .map((s) => s.trim().toLowerCase())
                    .filter((s) => InstallationController.MAP_STATUSES.includes(s));
                if (statuses.length > 0) {
                    qb = qb.andWhere('installation.serviceStatus IN (:...statuses)', { statuses });
                }
            }

            // Por defecto el mapa solo dibuja puntos ya ubicados
            if (withLocation !== 'all') {
                qb = qb.andWhere('installation.latitude IS NOT NULL AND installation.longitude IS NOT NULL');
            }

            if (city) {
                qb = qb.andWhere('UPPER(client.city) = :city', { city: city.toUpperCase().trim() });
            }
            if (sucursal) {
                qb = qb.andWhere('client.sucursal = :sucursal', { sucursal });
            }
            if (technician) {
                qb = qb.andWhere('installation.technician = :technician', { technician });
            }
            if (q) {
                qb = qb.andWhere(
                    `(client.fullName LIKE :q
                      OR client.installationAddress LIKE :q
                      OR installation.napLabel LIKE :q
                      OR installation.onuSerialNumber LIKE :q
                      OR installation.ipAddress LIKE :q)`,
                    { q: `%${q}%` }
                );
            }

            // Alcance de datos: el técnico solo ve las instalaciones asignadas a él
            const dataScope = getDataScopeForUser(req.user!);
            if (dataScope === 'assigned') {
                qb = qb.andWhere('installation.technician = :scopeTechnician', {
                    scopeTechnician: `${req.user!.firstName} ${req.user!.lastName}`,
                });
            }

            const installations = await qb.orderBy('client.fullName', 'ASC').getMany();
            return res.json(installations.map((installation) => this.toMapPoint(installation)));
        } catch (error) {
            console.error('Error obteniendo puntos del mapa:', error);
            return res.status(500).json({ message: 'Error al obtener los puntos del mapa' });
        }
    }

    /**
     * PATCH /api/installations/:id/location
     *
     * Ubica el punto en el mapa (pin colocado a mano, geocodificado o GPS).
     * Enviar { latitude: null, longitude: null } borra la ubicación.
     */
    async updateLocation(req: AuthRequest, res: Response) {
        try {
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.EDIT)) {
                return res.status(403).json({ message: 'No tienes permiso para editar instalaciones' });
            }

            const installationId = Number(req.params.id);
            if (!Number.isInteger(installationId) || installationId <= 0) {
                return res.status(400).json({ message: 'Instalación inválida' });
            }

            const installation = await this.installationRepository.findOne({ where: { id: installationId } });
            if (!installation) {
                return res.status(404).json({ message: 'Instalación no encontrada' });
            }
            if (!this.canEditInstallation(req, installation)) {
                return res.status(403).json({ message: 'Solo puedes editar las instalaciones asignadas a ti' });
            }

            const { latitude, longitude, locationSource } = req.body as {
                latitude?: number | string | null;
                longitude?: number | string | null;
                locationSource?: string;
            };

            if (latitude === null && longitude === null) {
                installation.latitude = null;
                installation.longitude = null;
                installation.locationSource = null;
                installation.locationUpdatedAt = new Date();
                await this.installationRepository.save(installation);
                return res.json({ message: 'Ubicación eliminada', latitude: null, longitude: null });
            }

            const lat = this.toCoordinate(latitude);
            const lng = this.toCoordinate(longitude);
            if (lat === null || lng === null) {
                return res.status(400).json({ message: 'Latitud y longitud son obligatorias' });
            }
            if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
                return res.status(400).json({ message: 'Coordenadas fuera de rango' });
            }

            installation.latitude = lat;
            installation.longitude = lng;
            installation.locationSource =
                locationSource === 'geocoded' || locationSource === 'gps' ? locationSource : 'manual';
            installation.locationUpdatedAt = new Date();

            await this.installationRepository.save(installation);

            return res.json({
                message: 'Ubicación actualizada',
                latitude: lat,
                longitude: lng,
                locationSource: installation.locationSource,
            });
        } catch (error) {
            console.error('Error actualizando la ubicación de la instalación:', error);
            return res.status(500).json({ message: 'Error al actualizar la ubicación' });
        }
    }

    /**
     * POST /api/installations/:id/geocode
     *
     * Sugiere ubicaciones para la dirección del cliente con Nominatim
     * (OpenStreetMap, sin API key). No guarda nada: el front confirma con
     * PATCH /location enviando locationSource='geocoded'.
     */
    async geocodeLocation(req: AuthRequest, res: Response) {
        try {
            if (!hasPermission(req.user || null, PERMISSIONS.INSTALLATIONS.EDIT)) {
                return res.status(403).json({ message: 'No tienes permiso para editar instalaciones' });
            }

            const installation = await this.installationRepository.findOne({
                where: { id: Number(req.params.id) },
                relations: ['client'],
            });
            if (!installation) {
                return res.status(404).json({ message: 'Instalación no encontrada' });
            }
            if (!this.canEditInstallation(req, installation)) {
                return res.status(403).json({ message: 'Solo puedes editar las instalaciones asignadas a ti' });
            }

            const { address: customAddress } = (req.body || {}) as { address?: string };
            const address = (
                customAddress ||
                [installation.client?.installationAddress, installation.client?.city, 'Colombia']
                    .filter(Boolean)
                    .join(', ')
            ).trim();

            if (!address) {
                return res.status(400).json({ message: 'La instalación no tiene dirección para geocodificar' });
            }

            const { query, provider, results } = await GeocodingService.search(address);
            return res.json({ address: query, provider, results });
        } catch (error) {
            console.error('Error geocodificando la dirección:', error);
            return res.status(502).json({ message: 'No fue posible consultar el servicio de geocodificación' });
        }
    }

    /** MySQL devuelve los DECIMAL como string: normaliza a número o null. */
    private toCoordinate(value: unknown): number | null {
        if (value === null || value === undefined || value === '') return null;
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }

    /** DTO ligero para el mapa: lo que necesitan los técnicos y la reutilización de puntos. */
    private toMapPoint(installation: Installation) {
        const latitude = this.toCoordinate(installation.latitude);
        const longitude = this.toCoordinate(installation.longitude);
        const client = installation.client;

        return {
            installationId: installation.id,
            clientId: client?.id ?? null,
            clientName: client?.fullName ?? null,
            identificationNumber: client?.identificationNumber ?? null,
            phone: client?.primaryPhone ?? null,
            address: client?.installationAddress ?? null,
            city: client?.city ?? null,
            sucursal: client?.sucursal ?? null,
            serviceStatus: installation.serviceStatus,
            latitude,
            longitude,
            hasLocation: latitude !== null && longitude !== null,
            locationSource: installation.locationSource ?? null,
            locationUpdatedAt: installation.locationUpdatedAt ?? null,
            serviceType: installation.serviceType,
            speedMbps: installation.speedMbps,
            monthlyFee: installation.monthlyFee,
            planName: installation.servicePlan?.name ?? null,
            onuSerialNumber: installation.onuSerialNumber ?? null,
            napLabel: installation.napLabel ?? null,
            ponId: installation.ponId ?? null,
            onuId: installation.onuId ?? null,
            ipAddress: installation.ipAddress ?? null,
            technician: installation.technician,
            scheduledTimeSlot: installation.scheduledTimeSlot ?? null,
            installationDate: installation.installationDate,
            retirementDate: installation.retirementDate ?? null,
        };
    }
}