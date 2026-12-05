import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateClientPortalOtps20261202120000 implements MigrationInterface {
    name = 'CreateClientPortalOtps20261202120000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE client_portal_otps (
                id INT NOT NULL AUTO_INCREMENT,
                clientId INT NOT NULL,
                codeHash VARCHAR(64) NOT NULL,
                expiresAt DATETIME NOT NULL,
                attempts INT NOT NULL DEFAULT 0,
                consumedAt DATETIME NULL,
                createdAt DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                INDEX IDX_client_portal_otps_clientId (clientId),
                PRIMARY KEY (id)
            ) ENGINE=InnoDB
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE client_portal_otps`);
    }
}
