import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, OneToMany, CreateDateColumn, UpdateDateColumn } from "typeorm";
import { Client } from "./Client";
import { SpeedHistory } from "./SpeedHistory";
import { ServicePlan } from "./ServicePlan";
import { ServiceSuspension } from "./ServiceSuspension";
import { dateOnlyTransformer } from "../utils/transformers";

@Entity("installations")
export class Installation {
    @PrimaryGeneratedColumn()
    id!: number;

    @ManyToOne(() => Client, client => client.installations)
    client!: Client;

    @Column({ type: 'enum', enum: ['activo', 'suspendido', 'retirado'], default: 'activo' })
    serviceStatus!: string;

    @Column({ type: 'date', transformer: dateOnlyTransformer })
    installationDate!: Date;

    @Column()
    serviceType!: string;

    @Column()
    speedMbps!: number;

    @ManyToOne(() => ServicePlan, { nullable: true })
    servicePlan?: ServicePlan;

    @Column({ nullable: true })
    routerModel!: string;

    // ONU-SN (serial de la ONU) asociado a la instalación.
    // Usamos el nombre de columna existente 'routerSerialNumber' para no romper datos previos,
    // pero exponemos la propiedad como 'onuSerialNumber' en el código.
    @Column({ name: 'routerSerialNumber', nullable: true, unique: true })
    onuSerialNumber!: string;

    // Identificador del puerto PON en el OLT (ej: 0/0/1)
    @Column({ nullable: true, length: 100 })
    ponId?: string;

    // Identificador interno numérico de la ONU en el puerto PON (ej: 15)
    @Column({ nullable: true, length: 100 })
    onuId?: string;

    @Column({ nullable: true })
    napLabel?: string;

    @Column({ nullable: true })
    ipAddress!: string;

    @Column()
    technician!: string;

    @Column({ type: 'text', nullable: true })
    notes!: string;

    @Column()
    monthlyFee!: number;

    @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
    installationFee!: number;

    @Column({ type: 'date', nullable: true, transformer: dateOnlyTransformer })
    nextPaymentDate!: Date;

    @Column({ type: 'date', nullable: true, transformer: dateOnlyTransformer })
    retirementDate?: Date;

    // Timestamp de cuándo se suspendió el servicio (para prorrateo por suspensión)
    @Column({ type: 'datetime', nullable: true })
    suspendedAt?: Date | null;

    @Column({ default: false })
    isActive!: boolean;

    // Flag: indica que la desconexión de la ONU en la OLT está programada (al llegar retirementDate)
    @Column({ default: false })
    oltDisconnectScheduled!: boolean;

    // Hora programada para la desconexión de ONU (formato HH:mm, ej: "08:00")
    @Column({ nullable: true, length: 5 })
    oltDisconnectTime?: string;

    // Franja horaria de la instalación (ej: "8:00 am a 10:00 am")
    @Column({ nullable: true, length: 30 })
    scheduledTimeSlot?: string;

    // --- Geolocalización del punto de instalación ---
    // La coordenada vive en la instalación (no en el cliente): es el punto físico
    // el que se instala, se retira y puede reutilizarse después.
    @Column({ type: 'decimal', precision: 10, scale: 7, nullable: true })
    latitude?: number | null;

    @Column({ type: 'decimal', precision: 11, scale: 7, nullable: true })
    longitude?: number | null;

    // Origen de la coordenada: ubicada a mano en el mapa, geocodificada desde la
    // dirección (exacta), geocodificada aproximada (centro de vía/barrio: sirve de
    // borrador, el técnico debe confirmarla), o capturada con GPS en campo.
    @Column({ type: 'enum', enum: ['manual', 'geocoded', 'geocoded_approx', 'gps'], nullable: true })
    locationSource?: string | null;

    @Column({ type: 'datetime', nullable: true })
    locationUpdatedAt?: Date | null;

    // Soft delete flags
    @Column({ default: false })
    isDeleted!: boolean;

    @Column({ type: 'datetime', nullable: true })
    deletedAt!: Date | null;

    @OneToMany(() => SpeedHistory, speedHistory => speedHistory.installation)
    speedHistory!: SpeedHistory[];

    @OneToMany(() => ServiceSuspension, suspension => suspension.installation)
    serviceSuspensions!: ServiceSuspension[];

    @CreateDateColumn()
    created_at!: Date;

    @UpdateDateColumn()
    updated_at!: Date;
}