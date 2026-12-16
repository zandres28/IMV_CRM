import { MigrationInterface, QueryRunner } from "typeorm";

export class RegeneratePrimeVideoPins20261216020000 implements MigrationInterface {
    name = 'RegeneratePrimeVideoPins20261216020000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Primer dígito = slot_index - 1 (perfil 1 = 0, perfil 2 = 1, …), resto aleatorio
        await queryRunner.query(`
            UPDATE netflix_slots s
            JOIN netflix_accounts a ON a.id = s.accountId
            SET s.pin = CONCAT((s.slot_index - 1) % 10, LPAD(FLOOR(RAND() * 10000), 4, '0'))
            WHERE a.platform = 'prime_video'
        `);
        // PIN fijado a mano por el admin para el cliente Edinson
        await queryRunner.query(`
            UPDATE netflix_slots s
            JOIN netflix_accounts a ON a.id = s.accountId
            JOIN clients c ON c.id = s.clientId
            SET s.pin = '00110'
            WHERE a.platform = 'prime_video' AND c.fullName LIKE '%EDINSON BARBETTI%'
        `);
    }

    public async down(_queryRunner: QueryRunner): Promise<void> {
        // Los PIN son aleatorios: no se puede restaurar el valor anterior
    }
}
