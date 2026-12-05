import { Router } from 'express';
import { N8nIntegrationController } from '../controllers/N8nIntegrationController';
import { PaymentStatementController } from '../controllers/PaymentStatementController';

const router = Router();

// Obtener datos para recordatorios de pago (n8n)
router.get('/payment-reminders', (req, res) => N8nIntegrationController.getPaymentReminders(req, res));

// Generar cuenta de cobro PDF (consecutivo {clientId}-{consecutivo}-{año})
router.get('/payment-statement', (req, res) => PaymentStatementController.getPaymentStatement(req, res));

// Marcar recordatorio como enviado
router.post('/mark-sent', (req, res) => N8nIntegrationController.markAsSent(req, res));

// Consultar deuda cliente (por teléfono)
router.get('/client-debt', (req, res) => N8nIntegrationController.getClientDebt(req, res));

// Verificar estado de pago en vivo por cliente+mes+año (re-check antes de envío n8n)
router.get('/check-payment-status', (req, res) => N8nIntegrationController.checkPaymentStatus(req, res));

// Obtener detalles cliente (sync contactos Chatwoot)
router.get('/client-details', (req, res) => N8nIntegrationController.getClientByPhone(req, res));
router.post('/reboot-modem', (req, res) => N8nIntegrationController.rebootModem(req, res));

// Registrar pago (Webhook)
router.post('/register-payment', (req, res) => N8nIntegrationController.registerPayment(req, res));

// Obtener candidatos a suspensión (corte automático día 6)
router.get('/suspension-candidates', (req, res) => N8nIntegrationController.getSuspensionCandidates(req, res));

// Procesar suspensiones automáticas (cron día 6 - llamar desde n8n)
router.post('/process-suspensions', (req, res) => N8nIntegrationController.processSuspensions(req, res));

// Resetear estado recordatorios (Admin/Tools)
router.post('/reset-reminders', (req, res) => N8nIntegrationController.resetRemindersStatus(req, res));

// Enviar promociones (imagenes/textos) vía n8n -> Devuelve lista de clientes activos con teléfono
router.post('/promotions/send', (req, res) => N8nIntegrationController.sendPromotions(req, res));

// Enviar avisos masivos (emergencias, mantenimiento, etc.) vía n8n -> Devuelve lista filtrada de destinatarios
router.post('/avisos/send', (req, res) => N8nIntegrationController.sendAviso(req, res));

export default router;
