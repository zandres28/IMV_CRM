import { Request, Response } from 'express';
import { Not } from 'typeorm';
import { AppDataSource } from '../config/database';
import { NetflixAccount } from '../entities/NetflixAccount';
import { NetflixSlot } from '../entities/NetflixSlot';
import { Client } from '../entities/Client';
import { AdditionalService } from '../entities/AdditionalService';
import { createNoteInteraction } from '../utils/interactionUtils';

type StreamingPlatform = 'netflix' | 'prime_video';

const PLATFORM_LABELS: Record<StreamingPlatform, string> = {
    netflix: 'Netflix',
    prime_video: 'Prime Video'
};

// El perfil se cobra con el servicio adicional cuyo nombre coincida con la plataforma
const PLATFORM_SERVICE_MATCHERS: Record<StreamingPlatform, (name: string) => boolean> = {
    netflix: (name) => name === 'netflix',
    prime_video: (name) => name.replace(/[\s_-]/g, '') === 'primevideo'
};

const normalizePlatform = (value: unknown): StreamingPlatform =>
    String(value || '').toLowerCase() === 'prime_video' ? 'prime_video' : 'netflix';

const PIN_LENGTHS: Record<StreamingPlatform, number> = {
    netflix: 4,
    prime_video: 5
};

// Primer dígito = posición de la cuenta en su plataforma (cuenta 1 = 0, cuenta 2 = 1, …); el resto aleatorio
const generatePins = (existingPins: string[], count: number, length = 4, firstDigit = 0): string[] => {
    const used = new Set(existingPins);
    const pins: string[] = [];
    let attempts = 0;
    while (pins.length < count && attempts < 5000) {
        const rest = Array.from({ length: length - 1 }, () => Math.floor(Math.random() * 10)).join('');
        const pin = `${firstDigit % 10}${rest}`;
        attempts++;
        if (used.has(pin)) continue;
        used.add(pin);
        pins.push(pin);
    }
    return pins;
};

interface SlotPayload {
    id: number;
    slotIndex: number;
    profileName: string;
    pin: string;
    assignedAt: string | null;
    free: boolean;
    client: { id: number; fullName: string; primaryPhone: string; status: string } | null;
    additionalService: { id: number; status: string; monthlyFee: number } | null;
}

interface AccountPayload {
    id: number;
    email: string;
    platform: StreamingPlatform;
    maxSlots: number;
    notes: string | null;
    paymentMethod: string | null;
    slots: SlotPayload[];
    freeSlots: number;
    occupiedSlots: number;
    full: boolean;
}

const serializeSlot = (slot: NetflixSlot): SlotPayload => ({
    id: slot.id,
    slotIndex: slot.slotIndex,
    profileName: slot.profileName,
    pin: slot.pin,
    assignedAt: slot.assignedAt ? slot.assignedAt.toISOString() : null,
    free: !slot.client,
    client: slot.client
        ? {
            id: slot.client.id,
            fullName: slot.client.fullName,
            primaryPhone: slot.client.primaryPhone,
            status: slot.client.status
        }
        : null,
    additionalService: slot.additionalService
        ? {
            id: slot.additionalService.id,
            status: slot.additionalService.status,
            monthlyFee: Number(slot.additionalService.monthlyFee) || 0
        }
        : null
});

const serializeAccount = (account: NetflixAccount): AccountPayload => {
    const slots = (account.slots || []).sort((a, b) => a.slotIndex - b.slotIndex);
    const occupied = slots.filter(s => s.client).length;
    return {
        id: account.id,
        email: account.email,
        platform: normalizePlatform(account.platform),
        maxSlots: account.maxSlots,
        notes: account.notes,
        paymentMethod: account.paymentMethod ?? null,
        slots: slots.map(serializeSlot),
        freeSlots: slots.length - occupied,
        occupiedSlots: occupied,
        full: slots.length > 0 && occupied >= slots.length
    };
};

const findActivePlatformService = async (clientId: number, platform: StreamingPlatform): Promise<AdditionalService | null> => {
    try {
        const services = await AppDataSource.getRepository(AdditionalService).find({
            where: { client: { id: clientId }, status: 'activo' },
            relations: ['client'],
            order: { startDate: 'DESC' }
        });
        const matches = PLATFORM_SERVICE_MATCHERS[platform];
        return services.find(s => matches((s.serviceName || '').toLowerCase().trim())) || null;
    } catch (e) {
        console.error(`Error buscando servicio ${PLATFORM_LABELS[platform]} activo:`, e);
        return null;
    }
};

export class NetflixAccountController {
    private accountRepository = AppDataSource.getRepository(NetflixAccount);
    private slotRepository = AppDataSource.getRepository(NetflixSlot);
    private clientRepository = AppDataSource.getRepository(Client);

    async getAll(req: Request, res: Response) {
        try {
            const platform = normalizePlatform(req.query.platform);
            const accounts = await this.accountRepository.find({
                where: { platform },
                relations: ['slots', 'slots.client', 'slots.additionalService'],
                order: { email: 'ASC', slots: { slotIndex: 'ASC' } }
            });
            return res.json(accounts.map(serializeAccount));
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al obtener las cuentas' });
        }
    }

    async create(req: Request, res: Response) {
        try {
            const { email, maxSlots, notes, paymentMethod } = req.body;
            const platform = normalizePlatform(req.body.platform);
            if (!email || !String(email).trim()) {
                return res.status(400).json({ message: 'El email de la cuenta es obligatorio' });
            }
            const count = Math.max(1, Math.min(Number(maxSlots) || 5, 8));

            const existingEmail = await this.accountRepository.findOne({ where: { email: String(email).trim(), platform } });
            if (existingEmail) {
                return res.status(400).json({ message: 'Ya existe una cuenta con ese email' });
            }

            const account = new NetflixAccount();
            account.email = String(email).trim();
            account.platform = platform;
            account.maxSlots = count;
            account.notes = notes || null;
            account.paymentMethod = paymentMethod ? String(paymentMethod).trim() : null;

            const saved = await this.accountRepository.save(account);

            const pins = generatePins([], count, PIN_LENGTHS[platform], await this.accountRepository.count({ where: { platform } }));
            const slots = pins.map((pin, i) => {
                const slot = new NetflixSlot();
                slot.account = saved;
                slot.slotIndex = i + 1;
                slot.profileName = `Perfil ${i + 1}`;
                slot.pin = pin;
                slot.client = null;
                slot.additionalService = null;
                slot.assignedAt = null;
                return slot;
            });
            await this.slotRepository.save(slots);

            const full = await this.accountRepository.findOne({
                where: { id: saved.id },
                relations: ['slots', 'slots.client', 'slots.additionalService']
            });
            if (!full) {
                return res.status(500).json({ message: 'Error al crear la cuenta' });
            }
            return res.status(201).json(serializeAccount(full));
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al crear la cuenta' });
        }
    }

    async update(req: Request, res: Response) {
        try {
            const { id } = req.params;
            const { email, maxSlots, notes, paymentMethod } = req.body;

            const account = await this.accountRepository.findOne({
                where: { id: parseInt(id) },
                relations: ['slots', 'slots.client', 'slots.additionalService']
            });
            if (!account) {
                return res.status(404).json({ message: 'Cuenta no encontrada' });
            }

            if (email !== undefined && String(email).trim() && String(email).trim() !== account.email) {
                const existing = await this.accountRepository.findOne({ where: { email: String(email).trim(), platform: account.platform } });
                if (existing && existing.id !== account.id) {
                    return res.status(400).json({ message: 'Ya existe otra cuenta con ese email' });
                }
                account.email = String(email).trim();
            }

            const prevMax = account.slots.length;
            const newMax = maxSlots !== undefined ? Math.max(1, Math.min(Number(maxSlots) || prevMax, 8)) : prevMax;

            if (newMax < prevMax) {
                const removable = account.slots
                    .filter(s => !s.client)
                    .sort((a, b) => b.slotIndex - a.slotIndex);
                const toRemove = removable.slice(0, prevMax - newMax);
                if (toRemove.length < prevMax - newMax) {
                    return res.status(400).json({ message: 'No se puede reducir la capacidad: hay perfiles ocupados' });
                }
                await this.slotRepository.remove(toRemove);
            } else if (newMax > prevMax) {
                const existingPins = account.slots.map(s => s.pin);
                const siblings = await this.accountRepository.find({
                    where: { platform: normalizePlatform(account.platform) },
                    select: ['id'],
                    order: { id: 'ASC' }
                });
                const accountIndex = siblings.findIndex(a => a.id === account.id);
                const firstDigit = accountIndex < 0 ? siblings.length : accountIndex;
                const newPins = generatePins(existingPins, newMax - prevMax, PIN_LENGTHS[normalizePlatform(account.platform)], firstDigit);
                const slots = newPins.map((pin, i) => {
                    const slot = new NetflixSlot();
                    slot.account = account;
                    slot.slotIndex = prevMax + i + 1;
                    slot.profileName = `Perfil ${prevMax + i + 1}`;
                    slot.pin = pin;
                    slot.client = null;
                    slot.additionalService = null;
                    slot.assignedAt = null;
                    return slot;
                });
                await this.slotRepository.save(slots);
            }

            if (notes !== undefined) account.notes = notes || null;
            if (paymentMethod !== undefined) account.paymentMethod = paymentMethod ? String(paymentMethod).trim() : null;
            account.maxSlots = newMax;
            await this.accountRepository.save(account);

            const full = await this.accountRepository.findOne({
                where: { id: account.id },
                relations: ['slots', 'slots.client', 'slots.additionalService']
            });
            if (!full) {
                return res.status(500).json({ message: 'Error al actualizar la cuenta' });
            }
            return res.json(serializeAccount(full));
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al actualizar la cuenta' });
        }
    }

    async remove(req: Request, res: Response) {
        try {
            const { id } = req.params;
            const result = await this.accountRepository.delete(parseInt(id));
            if (result.affected === 0) {
                return res.status(404).json({ message: 'Cuenta no encontrada' });
            }
            return res.status(204).send();
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al eliminar la cuenta' });
        }
    }

    async assignSlot(req: Request, res: Response) {
        try {
            const { slotId } = req.params;
            const { clientId, pin, profileName } = req.body;

            const client = await this.clientRepository.findOneBy({ id: parseInt(clientId) });
            if (!client) {
                return res.status(404).json({ message: 'Cliente no encontrado' });
            }

            const slot = await this.slotRepository.findOne({
                where: { id: parseInt(slotId) },
                relations: ['account', 'client']
            });
            if (!slot) {
                return res.status(404).json({ message: 'Perfil no encontrado' });
            }
            if (slot.client) {
                return res.status(400).json({ message: 'Ese perfil ya está asignado a un cliente' });
            }

            if (pin !== undefined && pin !== null && String(pin).trim()) {
                const pinLength = PIN_LENGTHS[normalizePlatform(slot.account.platform)];
                const newPin = String(pin).trim().padStart(pinLength, '0').slice(0, pinLength);
                const dup = await this.slotRepository.count({
                    where: { account: { id: slot.account.id }, pin: newPin, id: Not(slot.id) }
                });
                if (dup > 0) {
                    return res.status(400).json({ message: 'Ese PIN ya está en uso en esta cuenta' });
                }
                slot.pin = newPin;
            }

            if (profileName !== undefined && String(profileName).trim()) {
                slot.profileName = String(profileName).trim();
            }

            slot.client = client;
            slot.assignedAt = new Date();

            const platform = normalizePlatform(slot.account.platform);
            const label = PLATFORM_LABELS[platform];
            slot.additionalService = await findActivePlatformService(client.id, platform);

            await this.slotRepository.save(slot);

            await createNoteInteraction(
                client.id,
                `${label} asignado — Cuenta: ${slot.account.email} · ${slot.profileName} · PIN: ${slot.pin}`,
                `Cuentas ${label} (Asignación)`,
                (req as any).user?.id
            );

            const full = await this.accountRepository.findOne({
                where: { id: slot.account.id },
                relations: ['slots', 'slots.client', 'slots.additionalService']
            });
            if (!full) {
                return res.status(500).json({ message: 'Error al procesar la operación' });
            }
            return res.json(serializeAccount(full));
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al asignar el perfil' });
        }
    }

    async releaseSlot(req: Request, res: Response) {
        try {
            const { slotId } = req.params;

            const slot = await this.slotRepository.findOne({
                where: { id: parseInt(slotId) },
                relations: ['account', 'client']
            });
            if (!slot) {
                return res.status(404).json({ message: 'Perfil no encontrado' });
            }
            if (!slot.client) {
                return res.status(400).json({ message: 'Ese perfil ya está libre' });
            }

            const clientId = slot.client.id;
            const accountEmail = slot.account.email;
            const profileName = slot.profileName;
            const pin = slot.pin;
            const label = PLATFORM_LABELS[normalizePlatform(slot.account.platform)];

            slot.client = null;
            slot.additionalService = null;
            slot.assignedAt = null;
            await this.slotRepository.save(slot);

            await createNoteInteraction(
                clientId,
                `${label} liberado — Cuenta: ${accountEmail} · ${profileName} · PIN: ${pin}`,
                `Cuentas ${label} (Liberación)`,
                (req as any).user?.id
            );

            const full = await this.accountRepository.findOne({
                where: { id: slot.account.id },
                relations: ['slots', 'slots.client', 'slots.additionalService']
            });
            if (!full) {
                return res.status(500).json({ message: 'Error al procesar la operación' });
            }
            return res.json(serializeAccount(full));
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al liberar el perfil' });
        }
    }

    async updateSlot(req: Request, res: Response) {
        try {
            const { slotId } = req.params;
            const { profileName, pin } = req.body;

            const slot = await this.slotRepository.findOne({
                where: { id: parseInt(slotId) },
                relations: ['account']
            });
            if (!slot) {
                return res.status(404).json({ message: 'Perfil no encontrado' });
            }

            if (profileName !== undefined && String(profileName).trim()) {
                slot.profileName = String(profileName).trim();
            }

            if (pin !== undefined && pin !== null && String(pin).trim()) {
                const pinLength = PIN_LENGTHS[normalizePlatform(slot.account.platform)];
                const newPin = String(pin).trim().padStart(pinLength, '0').slice(0, pinLength);
                const dup = await this.slotRepository.count({
                    where: { account: { id: slot.account.id }, pin: newPin, id: Not(slot.id) }
                });
                if (dup > 0) {
                    return res.status(400).json({ message: 'Ese PIN ya está en uso en esta cuenta' });
                }
                slot.pin = newPin;
            }

            await this.slotRepository.save(slot);

            const full = await this.accountRepository.findOne({
                where: { id: slot.account.id },
                relations: ['slots', 'slots.client', 'slots.additionalService']
            });
            if (!full) {
                return res.status(500).json({ message: 'Error al procesar la operación' });
            }
            return res.json(serializeAccount(full));
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al actualizar el perfil' });
        }
    }

    async getByClient(req: Request, res: Response) {
        try {
            const { clientId } = req.params;
            const platform = normalizePlatform(req.query.platform);
            const slots = await this.slotRepository.find({
                where: { client: { id: parseInt(clientId) }, account: { platform } },
                relations: ['account', 'additionalService'],
                order: { assignedAt: 'DESC' }
            });
            const payload = slots.map(s => ({
                id: s.id,
                profileName: s.profileName,
                pin: s.pin,
                slotIndex: s.slotIndex,
                assignedAt: s.assignedAt ? s.assignedAt.toISOString() : null,
                account: {
                    id: s.account.id,
                    email: s.account.email,
                    notes: s.account.notes,
                    paymentMethod: s.account.paymentMethod
                },
                additionalService: s.additionalService
                    ? {
                        id: s.additionalService.id,
                        status: s.additionalService.status,
                        monthlyFee: Number(s.additionalService.monthlyFee) || 0
                    }
                    : null
            }));
            return res.json(payload);
        } catch (error) {
            console.error(error);
            return res.status(500).json({ message: 'Error al obtener los perfiles del cliente' });
        }
    }
}