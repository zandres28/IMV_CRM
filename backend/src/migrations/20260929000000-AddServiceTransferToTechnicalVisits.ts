import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Vincula una visita técnica espejo con el Traslado de Servicio que la originó:
 * cuando un traslado tiene fecha + técnico, se crea/actualiza una visita
 * type 'traslado' en technical_visits para que aparezca en la Agenda.
 */
export class AddServiceTransferToTechnicalVisits20260929000000 implements MigrationInterface {
    name = "AddServiceTransferToTechnicalVisits20260929000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE technical_visits ADD COLUMN serviceTransferId INT NULL`);
        await queryRunner.query(`CREATE UNIQUE INDEX UQ_technical_visits_serviceTransfer ON technical_visits (serviceTransferId)`);
        await queryRunner.query(`ALTER TABLE technical_visits ADD CONSTRAINT FK_technical_visits_serviceTransfer FOREIGN KEY (serviceTransferId) REFERENCES service_transfers(id) ON DELETE CASCADE`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE technical_visits DROP FOREIGN KEY FK_technical_visits_serviceTransfer`);
        await queryRunner.query(`DROP INDEX UQ_technical_visits_serviceTransfer ON technical_visits`);
        await queryRunner.query(`ALTER TABLE technical_visits DROP COLUMN serviceTransferId`);
    }
}
