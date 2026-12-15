import { AppDataSource } from "../config/database";
import { Installation } from "../entities/Installation";
import { OltService } from "./OltService";

export interface OnuSyncResult {
    installationId: number;
    clientId?: number;
    clientName: string;
    sn: string;
    ponId: string;
    onuId: string;
    previousDesc: string;
    newDesc: string;
    renamed: boolean;
    updatedFields: string[];
    online: boolean;
    controlFlag: number;
}

const httpError = (status: number, message: string) =>
    Object.assign(new Error(message), { status });

/**
 * Sincroniza la ONU de una instalación en ambos sentidos:
 *  1. Busca el SN en la OLT y renombra OnuDesc con el nombre del cliente (CRM → OLT).
 *  2. Copia PonId/OnuId de la OLT a la instalación (OLT → CRM).
 */
export async function syncInstallationWithOlt(installationId: number): Promise<OnuSyncResult> {
    const installationRepository = AppDataSource.getRepository(Installation);
    const installation = await installationRepository.findOne({
        where: { id: installationId },
        relations: { client: true },
    });

    if (!installation) throw httpError(404, "Instalación no encontrada");
    if (!installation.onuSerialNumber) {
        throw httpError(400, "La instalación no tiene número de serie de ONU registrado");
    }

    const clientName = installation.client?.fullName?.trim();
    if (!clientName) {
        throw httpError(400, "El cliente no tiene nombre registrado para renombrar la ONU");
    }

    const oltService = new OltService();
    const onu = await oltService.getOnuBySerial(installation.onuSerialNumber);
    if (!onu) {
        throw httpError(404, `ONU ${installation.onuSerialNumber} no encontrada en la OLT`);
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

    return {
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
    };
}

/**
 * Variante para flujos que no deben fallar ni bloquearse (crear/editar instalación):
 * nunca lanza y no espera más de `ms` si la OLT no responde.
 */
export async function syncInstallationWithOltSafe(
    installationId: number,
    ms = 6000
): Promise<OnuSyncResult | null> {
    const sync = syncInstallationWithOlt(installationId).catch((error: any) => {
        console.warn(`[onuSync] instalación ${installationId}: ${error.message}`);
        return null;
    });
    const timeout = new Promise<OnuSyncResult | null>((resolve) => setTimeout(() => resolve(null), ms));
    return Promise.race([sync, timeout]);
}

export interface PendingSyncResult {
    checked: number;
    matched: number;
    renamed: number;
}

/**
 * La ONU se escanea en la oficina, pero solo aparece en la OLT cuando se
 * conecta en el domicilio del cliente. Este barrido toma las instalaciones que
 * tienen SN pero sin PonId/OnuId, y en cuanto la ONU aparece registrada les
 * copia PonId/OnuId y el nombre del cliente (OnuDesc).
 *
 * Una sola lectura a la OLT por corrida (lista cacheada/single-flight) y las
 * renombradas se hacen SECUENCIALES: nunca fan-out.
 */
export async function syncPendingOnus(): Promise<PendingSyncResult> {
    const repo = AppDataSource.getRepository(Installation);
    const pending = await repo
        .createQueryBuilder("i")
        .leftJoinAndSelect("i.client", "client")
        .where("i.onuSerialNumber IS NOT NULL")
        .andWhere("i.onuSerialNumber <> ''")
        .andWhere("i.serviceStatus <> 'retirado'")
        .andWhere("i.isDeleted = :notDeleted", { notDeleted: false })
        .andWhere("(i.ponId IS NULL OR i.ponId = '' OR i.onuId IS NULL OR i.onuId = '')")
        .getMany();

    if (pending.length === 0) return { checked: 0, matched: 0, renamed: 0 };

    const oltService = new OltService();
    const onus = await oltService.getAllOnus();
    const bySn = new Map(onus.map((o) => [String(o.PonSn || "").toUpperCase(), o]));

    let matched = 0;
    let renamed = 0;
    for (const installation of pending) {
        const onu = bySn.get(String(installation.onuSerialNumber || "").toUpperCase());
        if (!onu) continue; // todavía no está conectada en el domicilio

        installation.ponId = onu.PonId;
        installation.onuId = String(onu.OnuId);
        await repo.save(installation);
        matched++;

        const clientName = installation.client?.fullName?.trim();
        if (clientName && (onu.OnuDesc || "").trim().toUpperCase() !== clientName.toUpperCase()) {
            await oltService.renameOnu(onu.PonId, String(onu.OnuId), clientName);
            renamed++;
        }
    }

    console.log(`[onuSync] pendientes=${pending.length} enlazadas=${matched} renombradas=${renamed}`);
    return { checked: pending.length, matched, renamed };
}
