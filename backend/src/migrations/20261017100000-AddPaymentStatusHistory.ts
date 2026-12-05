import { MigrationInterface, QueryRunner } from "typeorm";

export class AddPaymentStatusHistory20261017100000 implements MigrationInterface {
    name = 'AddPaymentStatusHistory20261017100000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`
            CREATE TABLE payment_status_history (
                id INT NOT NULL AUTO_INCREMENT,
                paymentId INT NOT NULL,
                previousStatus VARCHAR(20) NOT NULL,
                newStatus VARCHAR(20) NOT NULL,
                reason TEXT NULL,
                userId INT NULL,
                userName VARCHAR(150) NULL,
                created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                PRIMARY KEY (id),
                INDEX IDX_payment_status_history_payment (paymentId),
                CONSTRAINT FK_payment_status_history_payment
                    FOREIGN KEY (paymentId) REFERENCES payments(id) ON DELETE CASCADE
            ) ENGINE=InnoDB
        `);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE payment_status_history`);
    }
}
