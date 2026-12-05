import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, OneToMany, CreateDateColumn, UpdateDateColumn } from "typeorm";
import { Client } from "./Client";
import { Installation } from "./Installation";
import { PaymentStatusHistory } from "./PaymentStatusHistory";
import { dateOnlyTransformer } from "../utils/transformers";

@Entity("payments")
export class Payment {
    @PrimaryGeneratedColumn()
    id!: number;

    @ManyToOne(() => Client, client => client.payments)
    client!: Client;

    @ManyToOne(() => Installation, { nullable: true })
    installation?: Installation;

    @Column({ type: 'date', nullable: true, transformer: dateOnlyTransformer })
    paymentDate?: Date;

    @Column({ type: 'decimal', precision: 10, scale: 2 })
    amount!: number;

    @Column()
    paymentMonth!: string;

    @Column()
    paymentYear!: number;

    @Column({ type: 'date', transformer: dateOnlyTransformer })
    dueDate!: Date;

    @Column({ type: 'enum', enum: ['pendiente', 'pagado', 'vencido', 'anulado'], default: 'pendiente' })
    status!: string;

    @Column({ type: 'enum', enum: ['monthly', 'installation', 'other'], default: 'monthly' })
    paymentType!: 'monthly' | 'installation' | 'other';

    @Column({ type: 'varchar', length: 50, nullable: true, unique: true })
    externalId?: string;

    @Column({ type: 'enum', enum: ['efectivo', 'nequi', 'bancolombia', 'daviplata', 'transferencia', 'otro'], nullable: true })
    paymentMethod?: string;

    // Desglose del pago
    @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
    servicePlanAmount!: number;

    @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
    additionalServicesAmount!: number;

    @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
    productInstallmentsAmount!: number;

    @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
    installationFeeAmount!: number;

    // Descuento por días sin servicio (caídas)
    @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
    outageDiscountAmount!: number;

    @Column({ type: 'int', default: 0 })
    outageDays!: number;

    // Cuotas de productos futuras provisionadas (no vencidas en este mes)
    @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
    productFutureInstallmentsAmount!: number;

    @Column({ type: 'int', default: 0 })
    productFutureInstallmentsCount!: number;

    // Saldo anterior arrastrado: suma de cobros mensuales impagos de meses
    // anteriores incluidos en esta factura (para no perder deuda que no alcanzó
    // a ser notificada). Se cobra junto con el mes actual.
    @Column({ type: 'decimal', precision: 10, scale: 2, default: 0 })
    previousDebtAmount!: number;

    // IDs (separados por coma) de las facturas anteriores incluidas en esta.
    // Al pagar esta factura se marcan automáticamente como 'pagado'.
    @Column({ type: 'varchar', length: 500, nullable: true })
    previousDebtPayments?: string | null;

    // Prorrateo
    @Column({ default: false })
    isProrated!: boolean;

    @Column({ type: 'int', nullable: true })
    billedDays?: number;

    @Column({ type: 'int', nullable: true })
    totalDaysInMonth?: number;

    @Column({ type: 'text', nullable: true })
    notes!: string;

    // Bitácora de cambios de estado (anulaciones / reversiones) con usuario y motivo
    @OneToMany(() => PaymentStatusHistory, history => history.payment)
    statusHistory?: PaymentStatusHistory[];

    @CreateDateColumn()
    created_at!: Date;

    @UpdateDateColumn()
    updated_at!: Date;
}