import { Like } from "typeorm";
import { AppDataSource } from "../config/database";
import { TechnicalVisit } from "../entities/TechnicalVisit";
import { Technician } from "../entities/Technician";
import { User } from "../entities/User";
import { NotificationService } from "../services/NotificationService";

/** 'YYYY-MM-DD' → 'dd/mm/yyyy' (para mensajes legibles) */
const formatFecha = (value: string | Date | null | undefined): string => {
    if (!value) return '';
    const s = String(value).split('T')[0];
    const [y, m, d] = s.split('-');
    return y && m && d ? `${d}/${m}/${y}` : s;
};

/**
 * Notificación in-app al técnico asignado de una visita (patrón de
 * InstallationController): resolver usuario por userId → email → nombre
 * fuzzy, y crear Notification con link a la Agenda.
 * No lanza errores (todo queda en try/catch).
 */
export async function notifyVisitTechnician(
    visit: TechnicalVisit,
    kind: 'creada' | 'reagendada'
): Promise<void> {
    try {
        const userRepo = AppDataSource.getRepository(User);
        const technicianRepo = AppDataSource.getRepository(Technician);
        const tech = visit.technician
            || (await technicianRepo.findOne({ where: { id: visit.technicianId } }));
        if (!tech) return;

        let techUser: User | null = null;
        if (tech.userId) {
            techUser = await userRepo.findOne({ where: { id: tech.userId } });
        }
        if (!techUser && tech.email) {
            techUser = await userRepo.findOne({ where: { email: tech.email } });
        }
        if (!techUser) {
            const normStr = (s: string) =>
                (s || '').toLowerCase().trim().replace(/\s+/g, ' ')
                    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
            const target = normStr(tech.name);
            const parts = target.split(' ').filter(Boolean);
            // El fallback fuzzy solo necesita nombre/apellido: no cargar passwords ni todos los usuarios.
            const allUsers = parts.length
                ? await userRepo.find({
                    select: ['id', 'firstName', 'lastName', 'email'],
                    where: [
                        { firstName: Like(`%${parts[0]}%`) },
                        { lastName: Like(`%${parts[parts.length - 1]}%`) },
                    ],
                })
                : [];
            techUser = allUsers.find(u => {
                const fullName = normStr(`${u.firstName || ''} ${u.lastName || ''}`);
                return fullName === target || fullName.includes(target) || target.includes(fullName);
            }) || null;
        }
        if (!techUser) {
            console.warn(`[Visitas] Sin usuario CRM para el técnico "${tech.name}". Vincúlalo en Administración > Técnicos.`);
            return;
        }

        const clientName = visit.client?.fullName || `Cliente #${visit.clientId}`;
        const fecha = formatFecha(visit.scheduledDate);
        const franja = visit.timeSlot ? ` (${visit.timeSlot})` : '';
        const message = kind === 'creada'
            ? `Nueva visita pendiente - Cliente: ${clientName} - ${fecha}${franja}`
            : `Visita reagendada - Cliente: ${clientName} - ${fecha}${franja}`;

        await NotificationService.create(techUser, message, '/installations/agenda');
        console.log(`[Visitas] ✓ Notificación "${kind}" enviada a ${techUser.email}`);
    } catch (error) {
        console.error('Error al notificar al técnico de la visita:', error);
    }
}
