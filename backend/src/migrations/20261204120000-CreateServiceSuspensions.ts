import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateServiceSuspensions20261204120000 implements MigrationInterface {
    name = 'CreateServiceSuspensions20261204120000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE service_suspensions (
                id INT NOT NULL AUTO_INCREMENT,
                installationId INT NOT NULL,
                type ENUM('pausa','falta_pago') NOT NULL DEFAULT 'falta_pago',
                startDate DATE NOT NULL,
                endDate DATE NULL,
                notes TEXT NULL,
                created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                updated_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
                PRIMARY KEY (id),
                INDEX IDX_service_suspensions_installation (installationId),
                INDEX IDX_service_suspensions_type_end (type, endDate),
                CONSTRAINT FK_service_suspensions_installation
                    FOREIGN KEY (installationId) REFERENCES installations(id) ON DELETE CASCADE
            ) ENGINE=InnoDB
        `);

        // Las instalaciones que ya están suspendidas por morosidad no tienen
        // historial: se crea el periodo abierto para que la facturación pueda
        // prorratear los días sin servicio desde ahora.
        await queryRunner.query(`
            INSERT INTO service_suspensions (installationId, type, startDate, endDate, notes)
            SELECT id, 'falta_pago', DATE(suspendedAt), NULL, 'Migrado de installations.suspendedAt'
            FROM installations
            WHERE serviceStatus = 'suspendido' AND suspendedAt IS NOT NULL AND isDeleted = 0
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE service_suspensions`);
    }
}
