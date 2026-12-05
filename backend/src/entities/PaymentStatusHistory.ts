import { Entity, PrimaryGeneratedColumn, Column, ManyToOne, JoinColumn, CreateDateColumn } from "typeorm";
import { Payment } from "./Payment";

/**
 * Bitácora de cambios de estado de una factura (trazabilidad de anulaciones y
 * reversiones). Cada vez que se anula, reactiva o cambia el estado de un pago
 * desde el módulo de facturación se registra aquí quién lo hizo, cuándo y por qué.
 */
@Entity("payment_status_history")
export class PaymentStatusHistory {
    @PrimaryGeneratedColumn()
    id!: number;

    @ManyToOne(() => Payment, payment => payment.statusHistory, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'paymentId' })
    payment!: Payment;

    @Column({ type: 'varchar', length: 20 })
    previousStatus!: string;

    @Column({ type: 'varchar', length: 20 })
    newStatus!: string;

    @Column({ type: 'text', nullable: true })
    reason?: string | null;

    @Column({ type: 'int', nullable: true })
    userId?: number | null;

    @Column({ type: 'varchar', length: 150, nullable: true })
    userName?: string | null;

    @CreateDateColumn()
    created_at!: Date;
}
