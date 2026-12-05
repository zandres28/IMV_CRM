import cron from 'node-cron';
import { Brackets, LessThanOrEqual } from 'typeorm';
import { AppDataSource } from '../config/database';
import { Installation } from '../entities/Installation';
import { ServiceSuspension } from '../entities/ServiceSuspension';
import { OltService } from './OltService';
import { recalculatePendingMonthlyInvoice, todayString, toLocalDate } from '../utils/billingCalc';

type SuspensionType = 'pausa' | 'falta_pago';

function dateString(value: string | Date): string {
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const d = toLocalDate(value);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function getOltPosition(installation: Installation): Promise<{ ponId: string; onuId: string } | null> {
    if (installation.ponId && installation.onuId) {
        return { ponId: installation.ponId, onuId: String(installation.onuId) };
    }
    if (installation.onuSerialNumber) {
        const onu = await new OltService().getOnuBySerial(installation.onuSerialNumber);
        if (onu) return { ponId: onu.PonId, onuId: String(onu.OnuId) };
    }
    return null;
}

/** Suspensiones vigentes (sin cerrar o con fin futuro) de una instalación. */
async function findOpenSuspensions(installationId: number): Promise<ServiceSuspension[]> {
    const today = todayString();
    return AppDataSource.getRepository(ServiceSuspension)
        .createQueryBuilder('suspension')
        .where('suspension.installationId = :installationId', { installationId })
        .andWhere('suspension.startDate <= :today', { today })
        .andWhere(new Brackets(qb => {
            qb.where('suspension.endDate IS NULL')
                .orWhere('suspension.endDate > :today', { today });
        }))
        .getMany();
}

/**
 * Abre un periodo de suspensión si no hay uno vigente del mismo tipo.
 * Idempotente: llamarlo dos veces no duplica el registro.
 */
export async function openSuspension(
    installation: Installation,
    type: SuspensionType,
    until?: string | Date | null,
    notes?: string,
): Promise<ServiceSuspension> {
    const repository = AppDataSource.getRepository(ServiceSuspension);
    const open = await findOpenSuspensions(installation.id);
    const existing = open.find(suspension => suspension.type === type);
    if (existing) {
        // Permite reprogramar la fecha de una pausa ya abierta
        if (type === 'pausa' && until) {
            existing.endDate = dateString(until) as unknown as Date;
            return repository.save(existing);
        }
        return existing;
    }

    const suspension = repository.create({
        installation,
        type,
        startDate: todayString() as unknown as Date,
        endDate: until ? (dateString(until) as unknown as Date) : null,
        notes: notes || null,
    });
    return repository.save(suspension);
}

/** Cierra las suspensiones vigentes de una instalación (reanudación). */
export async function closeOpenSuspensions(installationId: number): Promise<void> {
    const open = await findOpenSuspensions(installationId);
    const today = todayString();
    const repository = AppDataSource.getRepository(ServiceSuspension);
    for (const suspension of open) {
        suspension.endDate = today as unknown as Date;
        await repository.save(suspension);
    }
}

/**
 * Registra el corte por morosidad. No hace nada si ya hay una suspensión
 * vigente (por ejemplo una pausa voluntaria).
 */
export async function recordPaymentSuspension(installation: Installation): Promise<void> {
    if ((await findOpenSuspensions(installation.id)).length > 0) return;
    await openSuspension(installation, 'falta_pago');
}

/**
 * Pausa voluntaria: apaga la ONU, marca la instalación suspendida y recalcula
 * la factura del mes en curso. `until` vacío = pausa indefinida.
 */
export async function pauseInstallation(
    installationId: number,
    until?: string | Date | null,
    notes?: string,
): Promise<Installation> {
    const repository = AppDataSource.getRepository(Installation);
    const installation = await repository.findOne({
        where: { id: installationId },
        relations: ['client'],
    });
    if (!installation) throw new Error('Instalación no encontrada');
    if (installation.serviceStatus === 'retirado') throw new Error('La instalación está retirada');

    const position = await getOltPosition(installation);
    if (position) {
        const oltService = new OltService();
        const onu = await oltService.getOnuByPonPort(position.ponId, parseInt(position.onuId));
        if (!onu || onu.ControlFlag !== 0) {
            await oltService.deactivateOnu(position.ponId, position.onuId);
        }
    }

    await openSuspension(installation, 'pausa', until, notes);

    if (installation.serviceStatus !== 'suspendido') {
        installation.serviceStatus = 'suspendido';
        installation.suspendedAt = new Date();
        installation.isActive = false;
        await repository.save(installation);
    }

    if (installation.client) {
        await recalculatePendingMonthlyInvoice(installation.client.id);
    }
    return installation;
}

/** Reanuda el servicio (manual o automático al cumplirse la fecha de pausa). */
export async function resumeInstallation(installationId: number): Promise<Installation> {
    const repository = AppDataSource.getRepository(Installation);
    const installation = await repository.findOne({
        where: { id: installationId },
        relations: ['client'],
    });
    if (!installation) throw new Error('Instalación no encontrada');

    const position = await getOltPosition(installation);
    if (position) {
        const oltService = new OltService();
        const onu = await oltService.getOnuByPonPort(position.ponId, parseInt(position.onuId));
        if (!onu || onu.ControlFlag !== 1) {
            await oltService.activateOnu(position.ponId, position.onuId);
        }
    }

    await closeOpenSuspensions(installation.id);

    installation.serviceStatus = 'activo';
    installation.suspendedAt = null;
    installation.isActive = true;
    await repository.save(installation);

    if (installation.client) {
        await recalculatePendingMonthlyInvoice(installation.client.id);
    }
    return installation;
}

/** Reactiva las pausas cuya fecha de reanudación ya llegó. */
export async function autoResumePausedInstallations(): Promise<number> {
    const today = todayString();
    const due = await AppDataSource.getRepository(ServiceSuspension).find({
        where: {
            type: 'pausa',
            endDate: LessThanOrEqual(today as unknown as Date),
        },
        relations: ['installation'],
    });

    let resumed = 0;
    for (const suspension of due) {
        const installation = suspension.installation;
        if (!installation || installation.isDeleted || installation.serviceStatus !== 'suspendido') continue;
        try {
            await resumeInstallation(installation.id);
            resumed++;
            console.log(`[Pausas] Reanudada instalación #${installation.id} (pausa hasta ${suspension.endDate})`);
        } catch (error: any) {
            console.error(`[Pausas] Error reanudando instalación #${installation.id}:`, error.message);
        }
    }
    return resumed;
}

export function startServiceSuspensionScheduler(): void {
    const run = async () => {
        try {
            await autoResumePausedInstallations();
        } catch (error: any) {
            console.error('[Pausas] Error general:', error.message);
        }
    };

    run();
    cron.schedule('*/10 * * * *', run, {
        timezone: process.env.TZ || 'America/Bogota',
    });

    console.log('[Pausas] Scheduler de reanudación automática iniciado (cada 10 minutos).');
}
