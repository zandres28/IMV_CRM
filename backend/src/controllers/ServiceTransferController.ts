import { Response } from "express";
import { AppDataSource } from "../config/database";
import { ServiceTransfer } from "../entities/ServiceTransfer";
import { Client } from "../entities/Client";
import { Installation } from "../entities/Installation";
import { TechnicalVisit, TechnicalVisitStatus } from "../entities/TechnicalVisit";
import { AuthRequest } from "../middlewares/auth.middleware";
import { createNoteInteraction } from "../utils/interactionUtils";
import { notifyVisitTechnician } from "../utils/visitNotifications";
import { Not } from "typeorm";

const transferRepository = AppDataSource.getRepository(ServiceTransfer);
const clientRepository = AppDataSource.getRepository(Client);
const visitRepository = AppDataSource.getRepository(TechnicalVisit);

// Date de columna 'date' → 'YYYY-MM-DD' (acepta Date o string ya en ISO)
const toDateString = (v: any): string => {
    if (!v) return '';
    return v instanceof Date ? v.toISOString().split('T')[0] : String(v).split('T')[0];
};

const TRANSFER_TO_VISIT_STATUS: Record<string, TechnicalVisitStatus> = {
    pendiente: 'programada',
    en_progreso: 'en_progreso',
    completado: 'completada',
    anulado: 'cancelada',
};

/**
 * Espejo del traslado en la Agenda de Visitas:
 *  - Con fecha + técnico (y no anulado) → crea/actualiza la visita type 'traslado'.
 *  - Sin fecha/técnico o anulado → elimina la visita espejo.
 *  - Solo avanza el estado de la visita si el traslado se completa (para no
 *    pisar el progreso que el técnico marca en la Agenda).
 * Notifica al técnico al crear o reasignar la visita.
 */
async function syncVisitFromTransfer(transfer: ServiceTransfer, userId?: number): Promise<void> {
    try {
        const scheduledDate = toDateString(transfer.scheduledDate);
        const shouldExist = !!(scheduledDate && transfer.technicianId && transfer.status !== 'anulado');

        const linked = await visitRepository.findOne({ where: { serviceTransferId: transfer.id } });

        if (!shouldExist) {
            if (linked) await visitRepository.remove(linked);
            return;
        }

        if (!linked) {
            const visit = visitRepository.create({
                clientId: transfer.clientId,
                technicianId: transfer.technicianId!,
                visitType: 'traslado',
                scheduledDate,
                timeSlot: null,
                address: transfer.newAddress,
                notes: transfer.notes || null,
                status: TRANSFER_TO_VISIT_STATUS[transfer.status] || 'programada',
                createdById: userId ?? null,
                serviceTransferId: transfer.id,
            });
            const saved = await visitRepository.save(visit);
            const full = await visitRepository.findOne({
                where: { id: saved.id },
                relations: { client: true, technician: true },
            });
            if (full) await notifyVisitTechnician(full, 'creada');
            return;
        }

        const dateChanged = toDateString(linked.scheduledDate) !== scheduledDate;
        const techChanged = (linked.technicianId ?? null) !== (transfer.technicianId ?? null);
        const addressChanged = (linked.address || null) !== (transfer.newAddress || null);
        const completed = transfer.status === 'completado' && linked.status !== 'completada';

        if (dateChanged) linked.scheduledDate = scheduledDate as any;
        if (techChanged && transfer.technicianId) linked.technicianId = transfer.technicianId;
        if (addressChanged) linked.address = transfer.newAddress || null;
        if (completed) linked.status = 'completada';

        if (dateChanged || techChanged || addressChanged || completed) {
            await visitRepository.save(linked);
            if (dateChanged || techChanged) {
                const full = await visitRepository.findOne({
                    where: { id: linked.id },
                    relations: { client: true, technician: true },
                });
                if (full) await notifyVisitTechnician(full, 'reagendada');
            }
        }
    } catch (error) {
        console.error('Error sincronizando visita desde traslado:', error);
    }
}

export const ServiceTransferController = {
    getAll: async (req: AuthRequest, res: Response) => {
        try {
            const transfers = await transferRepository.find({
                order: { requestDate: 'DESC' },
                relations: ['client', 'technician']
            });
            return res.json(transfers);
        } catch (error) {
            return res.status(500).json({ message: "Error al obtener los traslados", error });
        }
    },

    getByClient: async (req: AuthRequest, res: Response) => {
        try {
            const { clientId } = req.params;
            const transfers = await transferRepository.find({
                where: { clientId: parseInt(clientId) },
                order: { requestDate: 'DESC' },
                relations: ['technician']
            });
            return res.json(transfers);
        } catch (error) {
            return res.status(500).json({ message: "Error al obtener los traslados del cliente", error });
        }
    },

    create: async (req: AuthRequest, res: Response) => {
        try {
            const { 
                clientId, 
                newAddress, 
                requestDate, 
                notes, 
                cost,
                scheduledDate,
                technicianId,
                status
            } = req.body;
            
            const client = await clientRepository.findOneBy({ id: clientId });
            if (!client) {
                return res.status(404).json({ message: "Cliente no encontrado" });
            }

            // Calcular costo si no se proporciona
            let finalCost = cost;
            if (finalCost === undefined || finalCost === null) {
                const count = await transferRepository.count({
                    where: { 
                        clientId: parseInt(clientId.toString()),
                        status: Not('anulado')
                    }
                });
                finalCost = count === 0 ? 0 : 50000;
            }

            const transfer = transferRepository.create({
                clientId,
                previousAddress: client.installationAddress, // Dirección actual
                newAddress,
                requestDate: requestDate ? new Date(requestDate) : new Date(),
                scheduledDate: scheduledDate ? new Date(scheduledDate) : null,
                status: status || 'pendiente',
                cost: finalCost,
                notes,
                technicianId: technicianId ? parseInt(technicianId) : null
            } as any) as unknown as ServiceTransfer;

            const result = await transferRepository.save(transfer);

            // Traslado programado (fecha + técnico) → aparece en la Agenda de Visitas
            await syncVisitFromTransfer(result, req.user ? req.user.id : undefined);

            // Crear interacción automática si hay nota
            if (notes) {
                await createNoteInteraction(
                    clientId, 
                    notes, 
                    'Traslado de Servicio (Creación)', 
                    req.user ? req.user.id : undefined
                );
            }

            return res.status(201).json(result);
        } catch (error) {
            return res.status(500).json({ message: "Error al crear la solicitud de traslado", error });
        }
    },

    checkCost: async (req: AuthRequest, res: Response) => {
        try {
            const { clientId } = req.params;
            const count = await transferRepository.count({
                where: { 
                    clientId: parseInt(clientId),
                    status: Not('anulado')
                }
            });
            const cost = count === 0 ? 0 : 50000;
            return res.json({ cost, count });
        } catch (error) {
            return res.status(500).json({ message: "Error al verificar costo", error });
        }
    },

    update: async (req: AuthRequest, res: Response) => {
        try {
            const { id } = req.params;
            const { status, scheduledDate, completionDate, technicianId, notes, cost, newAddress, ponId, onuId } = req.body;

            const transfer = await transferRepository.findOne({ 
                where: { id: parseInt(id) },
                relations: ['client']
            });

            if (!transfer) {
                return res.status(404).json({ message: "Traslado no encontrado" });
            }

            // Si se marca como completado y antes no lo estaba
            if (status === 'completado' && transfer.status !== 'completado') {
                // Actualizar la dirección del cliente
                if (transfer.client) {
                    transfer.client.installationAddress = transfer.newAddress;
                    await clientRepository.save(transfer.client);
                }
                transfer.completionDate = completionDate || new Date();

                // Actualizar ponId y onuId de la instalación activa del cliente
                // (al cambiar de ubicación el ONU se conecta a un puerto diferente)
                const installationRepository = AppDataSource.getRepository(Installation);
                const installation = await installationRepository.findOne({
                    where: { client: { id: transfer.clientId }, isDeleted: false },
                    order: { id: 'DESC' }
                });
                if (installation) {
                    installation.ponId = ponId || undefined;
                    installation.onuId = onuId || undefined;
                    await installationRepository.save(installation);
                }
            }

            transferRepository.merge(transfer, req.body);

            // Crear interacción automática si cambia la nota
            if (notes !== undefined && notes !== transfer.notes && notes.trim() !== '') {
                if (transfer.client) {
                    await createNoteInteraction(
                        transfer.client.id, 
                        notes, 
                        'Traslado de Servicio (Actualización)', 
                        req.user ? req.user.id : undefined
                    );
                }
            }

            const result = await transferRepository.save(transfer);

            // Mantener la visita espejo en la Agenda al día con el traslado
            await syncVisitFromTransfer(result, req.user ? req.user.id : undefined);

            return res.json(result);
        } catch (error) {
            return res.status(500).json({ message: "Error al actualizar el traslado", error });
        }
    },

    delete: async (req: AuthRequest, res: Response) => {
        try {
            const { id } = req.params;
            const result = await transferRepository.delete(id);
            if (result.affected === 0) {
                return res.status(404).json({ message: "Traslado no encontrado" });
            }
            return res.json({ message: "Traslado eliminado" });
        } catch (error) {
            return res.status(500).json({ message: "Error al eliminar el traslado", error });
        }
    }
};
