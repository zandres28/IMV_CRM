import { AppDataSource } from '../config/database';
import { Installation } from '../entities/Installation';
import { Payment } from '../entities/Payment';
import { ServiceSuspension } from '../entities/ServiceSuspension';

const MS_PER_DAY = 1000 * 60 * 60 * 24;

export const MONTH_NAMES_LOWER = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

// Normaliza 'YYYY-MM-DD' a fecha local sin desfase
export function parseLocalDate(value: string | Date | undefined): Date | undefined {
    if (!value) return undefined;
    if (value instanceof Date) return value;
    const str = value as string;
    if (/T/.test(str)) return new Date(str);
    const [y, m, d] = str.split('-').map(Number);
    if (!y || !m || !d) return new Date(str);
    return new Date(y, m - 1, d);
}

export function toLocalDate(value: string | Date): Date {
    return parseLocalDate(value) as Date;
}

export function todayString(): string {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Días completos sin servicio que caen dentro de [rangeStart, rangeEnd).
 * Una suspensión abierta (endDate null) se cuenta hasta el fin del rango.
 */
export async function getSuspendedDays(installationId: number, rangeStart: Date, rangeEnd: Date): Promise<number> {
    const suspensions = await AppDataSource.getRepository(ServiceSuspension).find({
        where: { installation: { id: installationId } },
    });

    let days = 0;
    for (const suspension of suspensions) {
        const start = toLocalDate(suspension.startDate);
        const end = suspension.endDate ? toLocalDate(suspension.endDate) : rangeEnd;
        const overlapStart = start > rangeStart ? start : rangeStart;
        const overlapEnd = end < rangeEnd ? end : rangeEnd;
        if (overlapEnd > overlapStart) {
            days += Math.floor((overlapEnd.getTime() - overlapStart.getTime()) / MS_PER_DAY);
        }
    }
    return days;
}

async function hasSuspensionInRange(installationId: number, rangeStart: Date, rangeEnd: Date): Promise<boolean> {
    return (await getSuspendedDays(installationId, rangeStart, rangeEnd)) > 0;
}

export interface InstallationsAmountResult {
    amount: number;
    isProrated: boolean;
    billedDays: number;
    suspendedDays: number;
    installationsCount: number;
}

/**
 * Monto de planes de internet de un cliente para un mes, descontando los días
 * sin servicio (pausas voluntarias y cortes por morosidad).
 *
 * Reglas de inclusión:
 * - activas: siempre (salvo retiro anterior al mes)
 * - retiradas: solo si el retiro cae en el mes o después
 * - suspendidas: solo si tuvieron suspensión o retiro dentro del mes
 */
export async function computeInstallationsAmount(
    clientId: number,
    yearNum: number,
    monthIndex: number,
): Promise<InstallationsAmountResult> {
    const installationRepository = AppDataSource.getRepository(Installation);
    const firstDayOfMonth = new Date(yearNum, monthIndex, 1);
    const lastDayOfMonth = new Date(yearNum, monthIndex + 1, 0);

    const installations = await installationRepository.find({
        where: { client: { id: clientId }, isDeleted: false },
    });

    let amount = 0;
    let isProrated = false;
    let billedDays = 0;
    let suspendedDays = 0;
    let installationsCount = 0;

    for (const installation of installations) {
        const installDate = parseLocalDate(installation.installationDate as unknown as string)
            || new Date(installation.installationDate);
        if (!installDate || isNaN(installDate.getTime())) continue;
        if (installDate > lastDayOfMonth) continue;

        const retirementDate = installation.retirementDate
            ? (parseLocalDate(installation.retirementDate as unknown as string) || new Date(installation.retirementDate))
            : null;

        if (installation.serviceStatus === 'retirado') {
            if (!retirementDate || retirementDate < firstDayOfMonth) continue;
        } else if (installation.serviceStatus === 'suspendido') {
            const retiredThisMonth = retirementDate !== null && retirementDate >= firstDayOfMonth;
            const suspendedThisMonth = await hasSuspensionInRange(installation.id, firstDayOfMonth, lastDayOfMonth);
            if (!retiredThisMonth && !suspendedThisMonth) continue;
        }

        let billingStartDate = firstDayOfMonth;
        if (installDate > firstDayOfMonth) billingStartDate = installDate;

        let billingEndDate = lastDayOfMonth;
        if (retirementDate && retirementDate <= lastDayOfMonth) billingEndDate = retirementDate;

        if (billingEndDate < billingStartDate) continue;

        const isFullMonth =
            billingStartDate.getTime() === firstDayOfMonth.getTime() &&
            billingEndDate.getTime() === lastDayOfMonth.getTime();

        const baseDays = isFullMonth
            ? 30
            : Math.floor((billingEndDate.getTime() - billingStartDate.getTime()) / MS_PER_DAY);
        if (baseDays <= 0) continue;

        const suspended = await getSuspendedDays(installation.id, billingStartDate, billingEndDate);
        const activeDays = Math.max(0, baseDays - suspended);
        const monthlyFee = Number(installation.monthlyFee) || 0;

        let installationAmount: number;
        if (activeDays <= 0) {
            installationAmount = 0;
        } else if (baseDays >= 30 && activeDays >= baseDays) {
            installationAmount = monthlyFee;
        } else {
            installationAmount = Math.ceil((monthlyFee / 30) * activeDays / 100) * 100;
        }

        if (activeDays < baseDays) isProrated = true;

        amount += installationAmount;
        billedDays += baseDays;
        suspendedDays += Math.min(suspended, baseDays);
        installationsCount++;
    }

    return { amount, isProrated, billedDays, suspendedDays, installationsCount };
}

/**
 * Recalcula la factura mensual pendiente del mes indicado (por defecto el
 * actual) con los días de servicio reales. Se usa al pausar o reanudar un
 * servicio para no cobrar días sin internet.
 *
 * Solo ajusta el rubro de planes; adicionales, productos, descuentos y saldo
 * anterior se conservan intactos.
 */
export async function recalculatePendingMonthlyInvoice(clientId: number, date: Date = new Date()): Promise<void> {
    // Apagado a propósito hasta el 9-dic-2026: se revisan primero los montos.
    // Para activarlo: INVOICE_RECALC=1 en el .env del backend.
    if (process.env.INVOICE_RECALC !== '1') return;

    const monthName = MONTH_NAMES_LOWER[date.getMonth()];
    const yearNum = date.getFullYear();
    const paymentRepository = AppDataSource.getRepository(Payment);

    const payment = await paymentRepository.findOne({
        where: {
            client: { id: clientId },
            paymentMonth: monthName,
            paymentYear: yearNum,
            paymentType: 'monthly',
        },
    });

    if (!payment || payment.status === 'pagado' || payment.status === 'anulado') return;

    const calculation = await computeInstallationsAmount(clientId, yearNum, date.getMonth());
    const previousPlanAmount = Number(payment.servicePlanAmount || 0);
    const newTotal = Number(payment.amount || 0) + (calculation.amount - previousPlanAmount);

    if (newTotal <= 0) {
        await paymentRepository.remove(payment);
        return;
    }

    payment.servicePlanAmount = calculation.amount;
    payment.amount = Number(newTotal.toFixed(2));
    payment.isProrated = payment.isProrated || calculation.isProrated;
    if (calculation.billedDays > 0) payment.billedDays = calculation.billedDays;

    if (calculation.suspendedDays > 0) {
        const note = `Descuento por ${calculation.suspendedDays} día(s) suspendido(s)`;
        if (!payment.notes?.includes(note)) {
            payment.notes = (payment.notes ? payment.notes + ' | ' : '') + note;
        }
    }

    await paymentRepository.save(payment);
}
