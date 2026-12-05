import { Request, Response } from "express";
import crypto from "crypto";
import axios from "axios";
import { IsNull, MoreThan } from "typeorm";
import { AppDataSource } from "../config/database";
import { Client } from "../entities/Client";
import { Installation } from "../entities/Installation";
import { Payment } from "../entities/Payment";
import { AdditionalService } from "../entities/AdditionalService";
import { ProductSold } from "../entities/ProductSold";
import { ClientPortalOtp } from "../entities/ClientPortalOtp";
import { Interaction } from "../entities/Interaction";
import { OltService } from "../services/OltService";

// Portal público "Mi cuenta": el cliente valida su identidad con un código OTP
// que se envía por WhatsApp al número registrado. El código vive 10 minutos,
// se guarda hasheado y admite 5 intentos.

const OTP_TTL_MINUTES = 10;
const OTP_MAX_ATTEMPTS = 5;
const OTP_MAX_REQUESTS = 3;
const OTP_WINDOW_MINUTES = 15;

// Reinicio de módem desde el portal: tope por cliente para no castigar la OLT
// (cada reinicio deja la ONU fuera ~2 minutos y la OLT lo registra).
const SESSION_TTL_HOURS = 2;
const REBOOT_MAX_PER_HOUR = 2;
const REBOOT_SUBJECT = 'Reinicio de módem (portal)';

function secret(): string {
    return process.env.CLIENT_PORTAL_OTP_SECRET || process.env.JWT_SECRET || 'imv-portal';
}

function hashCode(code: string): string {
    return crypto.createHash('sha256').update(`${code}:${secret()}`).digest('hex');
}

// Token de sesión del portal: clientId + vencimiento firmados con HMAC.
function signToken(clientId: number): string {
    const payload = `${clientId}.${Date.now() + SESSION_TTL_HOURS * 60 * 60 * 1000}`;
    const mac = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
    return `${Buffer.from(payload).toString('base64url')}.${mac}`;
}

function readToken(token: string): number | null {
    const [raw, mac] = String(token || '').split('.');
    if (!raw || !mac) return null;
    let payload: string;
    try {
        payload = Buffer.from(raw, 'base64url').toString();
    } catch {
        return null;
    }
    const expected = crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
    if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;

    const [clientId, expiresAt] = payload.split('.');
    if (!clientId || Number(expiresAt) < Date.now()) return null;
    return Number(clientId);
}

function sameCode(code: string, hash: string): boolean {
    const a = Buffer.from(hashCode(code), 'hex');
    const b = Buffer.from(hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function normalizeId(value: unknown): string {
    return String(value ?? '').replace(/[\s.]/g, '').trim();
}

function normalizePhone(value: unknown): string {
    const digits = String(value ?? '').replace(/\D/g, '');
    if (digits.length === 10) return `57${digits}`;
    return digits;
}

async function sendWhatsApp(phone: string, text: string): Promise<boolean> {
    const configured = process.env.EVOLUTION_API_URL || 'https://imvevoapi.duckdns.org';
    // En el VPS el puerto 8080 está cerrado: la API solo responde por 443 a través del proxy.
    const baseUrl = configured.replace('http://', 'https://').replace(':8080', '').replace(/\/$/, '');
    const instance = process.env.EVOLUTION_INSTANCE_NAME || process.env.EVOLUTION_INSTANCE || 'imv_chatwoot3';
    const apiKey = process.env.EVOLUTION_API_KEY || '';
    if (!apiKey || !phone) return false;

    try {
        const response = await axios.post(
            `${baseUrl}/message/sendText/${instance}`,
            { number: phone, text },
            { headers: { 'Content-Type': 'application/json', apikey: apiKey }, timeout: 15000 }
        );
        return response.status >= 200 && response.status < 300;
    } catch (error) {
        console.error('[PORTAL] Error enviando código por WhatsApp:', error instanceof Error ? error.message : error);
        return false;
    }
}

const YES = { message: 'Si el número de identificación está registrado, enviamos un código de 6 dígitos al WhatsApp del titular. Revisa tus mensajes.' };

export const ClientPortalController = {
    // POST /api/public/portal/request-otp  { identificationNumber }
    requestOtp: async (req: Request, res: Response) => {
        try {
            const identificationNumber = normalizeId(req.body?.identificationNumber);
            if (!identificationNumber) {
                return res.status(400).json({ message: 'Escribe tu número de identificación.' });
            }

            const clientRepository = AppDataSource.getRepository(Client);
            const client = await clientRepository.findOne({ where: { identificationNumber } });
            if (!client) return res.json(YES);

            const otpRepository = AppDataSource.getRepository(ClientPortalOtp);
            const windowStart = new Date(Date.now() - OTP_WINDOW_MINUTES * 60 * 1000);
            const recent = await otpRepository
                .createQueryBuilder('otp')
                .where('otp.clientId = :clientId', { clientId: client.id })
                .andWhere('otp.createdAt > :windowStart', { windowStart })
                .getCount();
            if (recent >= OTP_MAX_REQUESTS) {
                return res.status(429).json({ message: `Ya enviamos varios códigos. Espera ${OTP_WINDOW_MINUTES} minutos o escríbenos por WhatsApp.` });
            }

            const phone = normalizePhone(client.primaryPhone);
            if (phone.length < 10) {
                return res.status(400).json({ message: 'No tenemos un WhatsApp válido registrado. Escríbenos por WhatsApp para actualizar tus datos.' });
            }

            const code = crypto.randomInt(100000, 1000000).toString();
            const otp = await otpRepository.save(otpRepository.create({
                clientId: client.id,
                codeHash: hashCode(code),
                expiresAt: new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000),
                attempts: 0,
                consumedAt: null
            }));

            const sent = await sendWhatsApp(phone,
                `IMV Internet: tu código para consultar tu cuenta es ${code}. Vence en ${OTP_TTL_MINUTES} minutos. No lo compartas con nadie.`);

            if (!sent) {
                // Si no salió el mensaje, el código no sirve: no dejamos fila pendiente.
                await otpRepository.delete(otp.id);
                return res.status(502).json({ message: 'No pudimos enviar el código por WhatsApp. Intenta de nuevo o escríbenos por WhatsApp.' });
            }

            return res.json({ ...YES, phoneHint: phone.slice(-3) });
        } catch (error) {
            console.error('[PORTAL] Error solicitando OTP:', error);
            return res.status(500).json({ message: 'Error interno. Intenta de nuevo.' });
        }
    },

    // POST /api/public/portal/verify  { identificationNumber, code }
    verifyOtp: async (req: Request, res: Response) => {
        try {
            const identificationNumber = normalizeId(req.body?.identificationNumber);
            const code = String(req.body?.code ?? '').replace(/\D/g, '');
            if (!identificationNumber || code.length !== 6) {
                return res.status(400).json({ message: 'Escribe tu identificación y el código de 6 dígitos.' });
            }

            const clientRepository = AppDataSource.getRepository(Client);
            const client = await clientRepository.findOne({ where: { identificationNumber } });
            if (!client) return res.status(401).json({ message: 'Código inválido o vencido. Solicita uno nuevo.' });

            const otpRepository = AppDataSource.getRepository(ClientPortalOtp);
            const otp = await otpRepository.findOne({
                where: { clientId: client.id, consumedAt: IsNull() },
                order: { id: 'DESC' }
            });

            if (!otp) return res.status(401).json({ message: 'Código inválido o vencido. Solicita uno nuevo.' });
            if (otp.expiresAt.getTime() < Date.now()) {
                return res.status(401).json({ message: 'El código venció. Solicita uno nuevo.' });
            }
            if (otp.attempts >= OTP_MAX_ATTEMPTS) {
                return res.status(429).json({ message: 'Demasiados intentos con este código. Solicita uno nuevo.' });
            }
            if (!sameCode(code, otp.codeHash)) {
                otp.attempts += 1;
                await otpRepository.save(otp);
                return res.status(401).json({ message: 'Código incorrecto. Verifícalo e intenta de nuevo.' });
            }

            otp.consumedAt = new Date();
            await otpRepository.save(otp);

            return res.json({ ...(await buildPortalPayload(client)), token: signToken(client.id) });
        } catch (error) {
            console.error('[PORTAL] Error verificando OTP:', error);
            return res.status(500).json({ message: 'Error interno. Intenta de nuevo.' });
        }
    },

    // POST /api/public/portal/reboot  { token }
    rebootOnu: async (req: Request, res: Response) => {
        try {
            const clientId = readToken(String(req.body?.token ?? ''));
            if (!clientId) return res.status(401).json({ message: 'Tu sesión venció. Vuelve a ingresar con tu cédula.' });

            const installationRepository = AppDataSource.getRepository(Installation);
            const installation = await installationRepository.findOne({
                where: { client: { id: clientId }, serviceStatus: 'activo', isDeleted: false },
                order: { id: 'DESC' }
            });
            if (!installation) {
                return res.status(400).json({ message: 'No encontramos una instalación activa a tu nombre. Escríbenos por WhatsApp.' });
            }
            if (!installation.ponId || !installation.onuId) {
                return res.status(400).json({ message: 'Tu módem no está registrado en la red. Escríbenos por WhatsApp para revisarlo.' });
            }

            const interactionRepository = AppDataSource.getRepository(Interaction);
            const since = new Date(Date.now() - 60 * 60 * 1000);
            const recent = await interactionRepository.count({
                where: { clientId, subject: REBOOT_SUBJECT, created_at: MoreThan(since) }
            });
            if (recent >= REBOOT_MAX_PER_HOUR) {
                return res.status(429).json({
                    message: `Ya reiniciaste tu módem ${REBOOT_MAX_PER_HOUR} veces en la última hora. Espera un poco antes de intentarlo de nuevo.`
                });
            }

            await new OltService().rebootOnu(installation.ponId, installation.onuId);

            await interactionRepository.save(interactionRepository.create({
                clientId,
                subject: REBOOT_SUBJECT,
                description: 'El cliente reinició su módem desde el portal Mi Cuenta.',
                status: 'completado',
                priority: 'baja',
                completedDate: new Date()
            }));

            return res.json({ message: 'Listo. Tu módem se está reiniciando y la conexión vuelve en unos 2 minutos.' });
        } catch (error) {
            console.error('[PORTAL] Error reiniciando módem:', error);
            return res.status(503).json({ message: 'No pudimos reiniciar tu módem en este momento. Intenta de nuevo en unos minutos o escríbenos por WhatsApp.' });
        }
    }
};

async function buildPortalPayload(client: Client) {
    const installationRepository = AppDataSource.getRepository(Installation);
    const installations = await installationRepository.find({
        where: { client: { id: client.id }, isDeleted: false },
        relations: ['servicePlan'],
        order: { id: 'DESC' }
    });

    const additionalServiceRepository = AppDataSource.getRepository(AdditionalService);
    const additionalServices = await additionalServiceRepository.find({
        where: { client: { id: client.id }, status: 'activo' },
        order: { id: 'DESC' }
    });

    const productRepository = AppDataSource.getRepository(ProductSold);
    const products = await productRepository.find({
        where: { client: { id: client.id } },
        relations: ['installmentPayments'],
        order: { id: 'DESC' }
    });

    const paymentRepository = AppDataSource.getRepository(Payment);
    const payments = await paymentRepository.find({
        where: { client: { id: client.id } },
        order: { dueDate: 'DESC' },
        take: 24
    });

    const pending = payments.filter(p => p.status === 'pendiente' || p.status === 'vencido')
        .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

    const monthlyTotal = installations
        .filter(i => i.serviceStatus === 'activo')
        .reduce((sum, i) => sum + Number(i.monthlyFee || 0), 0)
        + additionalServices.reduce((sum, s) => sum + Number(s.monthlyFee || 0), 0);

    return {
        client: {
            fullName: client.fullName,
            identificationNumber: client.identificationNumber,
            status: client.status,
            city: client.city
        },
        installations: installations.map(i => ({
            planName: i.servicePlan?.name || i.serviceType,
            speedMbps: i.speedMbps,
            monthlyFee: Number(i.monthlyFee || 0),
            serviceStatus: i.serviceStatus,
            installationDate: i.installationDate,
            nextPaymentDate: i.nextPaymentDate
        })),
        additionalServices: additionalServices.map(s => ({
            serviceName: s.serviceName,
            monthlyFee: Number(s.monthlyFee || 0)
        })),
        products: products.map(p => ({
            productName: p.productName,
            totalAmount: Number(p.totalAmount || 0),
            installments: p.installments,
            installmentAmount: Number(p.installmentAmount || 0),
            paidInstallments: (p.installmentPayments || []).filter(pi => pi.status === 'completado').length,
            nextDueDate: (p.installmentPayments || [])
                .filter(pi => pi.status === 'pendiente')
                .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime())[0]?.dueDate ?? null,
            status: p.status
        })),
        summary: {
            monthlyTotal,
            totalPending: pending.reduce((sum, p) => sum + Number(p.amount || 0), 0),
            nextDueDate: pending[0]?.dueDate ?? null
        },
        invoices: payments.map(p => ({
            month: p.paymentMonth,
            year: p.paymentYear,
            amount: Number(p.amount || 0),
            dueDate: p.dueDate,
            status: p.status,
            type: p.paymentType,
            details: {
                servicePlan: Number(p.servicePlanAmount || 0),
                additionalServices: Number(p.additionalServicesAmount || 0),
                products: Number(p.productInstallmentsAmount || 0),
                installationFee: Number(p.installationFeeAmount || 0),
                previousDebt: Number(p.previousDebtAmount || 0),
                discount: Number(p.outageDiscountAmount || 0),
                isProrated: p.isProrated,
                billedDays: p.billedDays,
                notes: p.notes
            }
        }))
    };
}
