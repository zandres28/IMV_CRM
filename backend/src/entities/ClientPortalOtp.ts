import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, Index } from "typeorm";

// Códigos de un solo uso para que el cliente entre al portal público (mi-cuenta).
// El código se guarda hasheado; nunca en claro.
@Entity("client_portal_otps")
export class ClientPortalOtp {
    @PrimaryGeneratedColumn()
    id!: number;

    @Index()
    @Column({ type: 'int' })
    clientId!: number;

    @Column({ length: 64 })
    codeHash!: string;

    @Column({ type: 'datetime' })
    expiresAt!: Date;

    @Column({ type: 'int', default: 0 })
    attempts!: number;

    @Column({ type: 'datetime', nullable: true })
    consumedAt!: Date | null;

    @CreateDateColumn()
    createdAt!: Date;
}
