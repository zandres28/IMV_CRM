import {
    Entity,
    PrimaryGeneratedColumn,
    Column,
    ManyToOne,
    JoinColumn,
    CreateDateColumn,
    UpdateDateColumn,
} from "typeorm";
import { Installation } from "./Installation";
import { dateOnlyTransformer } from "../utils/transformers";

/**
 * Periodo en que una instalación no prestó servicio.
 *
 * - `pausa`: solicitud voluntaria del cliente (vacaciones, dinero, emergencia).
 *   No se cobra y la ONU se reactiva sola en `endDate` (o a mano si es null).
 * - `falta_pago`: corte por morosidad. Solo se cobran los días con servicio.
 *
 * Se guarda el historial completo (no solo el último corte) porque la
 * facturación necesita prorratear cada mes con los días realmente suspendidos.
 */
@Entity("service_suspensions")
export class ServiceSuspension {
    @PrimaryGeneratedColumn()
    id!: number;

    @Column()
    installationId!: number;

    @ManyToOne(() => Installation, installation => installation.serviceSuspensions, { onDelete: "CASCADE" })
    @JoinColumn({ name: "installationId" })
    installation!: Installation;

    @Column({ type: "enum", enum: ["pausa", "falta_pago"], default: "falta_pago" })
    type!: "pausa" | "falta_pago";

    @Column({ type: "date", transformer: dateOnlyTransformer })
    startDate!: Date;

    // null = suspensión indefinida (se reanuda a mano)
    @Column({ type: "date", nullable: true, transformer: dateOnlyTransformer })
    endDate!: Date | null;

    @Column({ type: "text", nullable: true })
    notes!: string | null;

    @CreateDateColumn()
    created_at!: Date;

    @UpdateDateColumn()
    updated_at!: Date;
}
